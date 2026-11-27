import "server-only";
import { Types } from "mongoose";
import {
  ATTENDANCE_STATUS_LABELS,
  WORKING_EMPLOYMENT_STATUSES,
  type AttendanceSource,
  type AttendanceStatus,
} from "@/lib/constants";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { computeTimings, type AttendanceMonthSummary } from "@/lib/hr/attendance-calc";
import { dayKeyOf, istDateTime, monthBounds, monthDays } from "@/lib/hr/calendar";
import { escapeRegex, paginated, skipFor } from "@/lib/list-params";
import { connectToDatabase, withTransaction } from "@/lib/mongodb";
import { hasPermission } from "@/lib/permissions";
import { parseDateInputIST } from "@/lib/utils/date";
import type { BulkAttendanceData, MarkAttendanceData } from "@/lib/validations/attendance";
import { AttendanceModel, type AttendanceDoc } from "@/models/attendance";
import { EmployeeModel } from "@/models/employee";
import { LeaveRequestModel } from "@/models/leave-request";
import type { ListParams, Paginated, SessionUser } from "@/types";
import { getAccountsSettings, type HrSettings } from "../accounts/settings.service";
import { logActivity } from "../activity.service";
import { isoOrNull } from "../lookup.service";
import { andFilters, toObjectId } from "../scope";
import { monthlyAttendanceSummaries } from "./attendance-summary";
import { getOwnEmployee, resolveEmployeeScope } from "./employee-access";
import { employeesOnDay } from "./employee.service";

export type AttendanceRecordDto = {
  id: string;
  employeeId: string;
  date: string;
  dateKey: string;
  status: AttendanceStatus;
  checkInAt: string | null;
  checkOutAt: string | null;
  workedMinutes: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  overtimeMinutes: number;
  source: AttendanceSource;
  leaveRequestId: string | null;
  notes: string;
  corrections: { at: string; byName: string; reason: string }[];
};

export type DayKind = "working" | "weekly_off" | "holiday";

function requireManage(user: SessionUser) {
  if (!hasPermission(user, "attendance:manage")) throw new ForbiddenError();
}

function toDto(r: AttendanceDoc): AttendanceRecordDto {
  return {
    id: r._id.toString(),
    employeeId: r.employee.toString(),
    date: r.date.toISOString(),
    dateKey: dayKeyOf(r.date),
    status: r.status as AttendanceStatus,
    checkInAt: isoOrNull(r.checkInAt),
    checkOutAt: isoOrNull(r.checkOutAt),
    workedMinutes: r.workedMinutes ?? 0,
    lateMinutes: r.lateMinutes ?? 0,
    earlyLeaveMinutes: r.earlyLeaveMinutes ?? 0,
    overtimeMinutes: r.overtimeMinutes ?? 0,
    source: r.source as AttendanceSource,
    leaveRequestId: r.leaveRequest?.toString() ?? null,
    notes: r.notes ?? "",
    corrections: (r.corrections ?? []).map((c) => ({ at: c.at.toISOString(), byName: c.byName ?? "", reason: c.reason })),
  };
}

export function dayKindOf(dayKey: string, hr: HrSettings): { kind: DayKind; holidayName: string | null } {
  const holiday = hr.holidays.find((h) => h.date === dayKey);
  if (holiday) return { kind: "holiday", holidayName: holiday.name };
  const [y, m, d] = dayKey.split("-").map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return { kind: hr.weeklyOffDays.includes(weekday) ? "weekly_off" : "working", holidayName: null };
}

// ── Self-service check-in / check-out ───────────────────────────────────

export type TodayAttendance = {
  employee: { id: string; fullName: string; employeeCode: string } | null;
  todayKey: string;
  dayKind: DayKind;
  holidayName: string | null;
  record: AttendanceRecordDto | null;
  allowSelfCheckIn: boolean;
  workdayStart: string;
  workdayEnd: string;
  canPunch: boolean;
};

export async function todayAttendance(user: SessionUser, now = new Date()): Promise<TodayAttendance> {
  await connectToDatabase();
  const { hr } = await getAccountsSettings();
  const todayKey = dayKeyOf(now);
  const day = dayKindOf(todayKey, hr);
  const own = await getOwnEmployee(user);
  const record = own
    ? ((await AttendanceModel.findOne({ employee: own.id, date: parseDateInputIST(todayKey) }).lean()) as AttendanceDoc | null)
    : null;
  return {
    employee: own ? { id: own.id, fullName: own.fullName, employeeCode: own.employeeCode } : null,
    todayKey,
    dayKind: day.kind,
    holidayName: day.holidayName,
    record: record ? toDto(record) : null,
    allowSelfCheckIn: hr.allowSelfCheckIn,
    workdayStart: hr.workdayStart,
    workdayEnd: hr.workdayEnd,
    canPunch: Boolean(own?.isActive) && hr.allowSelfCheckIn,
  };
}

/** Check-in/out at the server's clock — the employee cannot choose the time. */
export async function punch(user: SessionUser, action: "check_in" | "check_out", now = new Date()) {
  await connectToDatabase();
  const own = await getOwnEmployee(user);
  if (!own) throw new ForbiddenError("Your login is not linked to an employee record. Ask HR to link it.");
  if (!own.isActive) throw new ForbiddenError("Your employee record is not active.");
  const { hr } = await getAccountsSettings();
  if (!hr.allowSelfCheckIn) throw new ForbiddenError("Self check-in is turned off. Ask HR to mark your attendance.");
  const todayKey = dayKeyOf(now);
  const date = parseDateInputIST(todayKey);
  const existing = await AttendanceModel.findOne({ employee: own.id, date });

  if (action === "check_in") {
    if (existing?.checkInAt) throw new ConflictError("You have already checked in today.");
    if (existing && existing.status === "leave") throw new ConflictError("You are on approved leave today.");
    const timings = computeTimings(now, null, hr);
    const status: AttendanceStatus = "present";
    if (existing) {
      existing.set({ status, checkInAt: now, lateMinutes: timings.lateMinutes, source: "self", updatedBy: user.id });
      await existing.save();
    } else {
      await AttendanceModel.create({ employee: own.id, date, status, checkInAt: now, lateMinutes: timings.lateMinutes, source: "self", updatedBy: user.id });
    }
    await logActivity({
      actor: user,
      action: "attendance.check_in",
      entityType: "attendance",
      entityId: new Types.ObjectId(own.id),
      entityLabel: own.fullName,
      message: `Checked in${timings.lateMinutes ? ` (${timings.lateMinutes} min late)` : ""}`,
    });
    return { action, lateMinutes: timings.lateMinutes };
  }

  if (!existing?.checkInAt) throw new ConflictError("Check in first.");
  if (existing.checkOutAt) throw new ConflictError("You have already checked out today.");
  const timings = computeTimings(existing.checkInAt, now, hr);
  const kind = dayKindOf(todayKey, hr).kind;
  existing.set({
    checkOutAt: now,
    workedMinutes: timings.workedMinutes,
    lateMinutes: timings.lateMinutes,
    earlyLeaveMinutes: kind === "working" ? timings.earlyLeaveMinutes : 0,
    overtimeMinutes: timings.overtimeMinutes,
    status: timings.status,
    updatedBy: user.id,
  });
  await existing.save();
  await logActivity({
    actor: user,
    action: "attendance.check_out",
    entityType: "attendance",
    entityId: new Types.ObjectId(own.id),
    entityLabel: own.fullName,
    message: `Checked out after ${Math.floor(timings.workedMinutes / 60)}h ${timings.workedMinutes % 60}m (${ATTENDANCE_STATUS_LABELS[timings.status]})`,
  });
  return { action, workedMinutes: timings.workedMinutes, status: timings.status };
}

// ── Admin register and corrections ──────────────────────────────────────

export type RegisterRow = {
  employeeId: string;
  employeeCode: string;
  fullName: string;
  designation: string;
  record: AttendanceRecordDto | null;
};

export async function dailyRegister(user: SessionUser, dayKey: string) {
  requireManage(user);
  await connectToDatabase();
  const { hr } = await getAccountsSettings();
  const date = parseDateInputIST(dayKey);
  const employees = await employeesOnDay(date);
  const records = (await AttendanceModel.find({ date, employee: { $in: employees.map((e) => e._id) } }).lean()) as AttendanceDoc[];
  const byEmployee = new Map(records.map((r) => [r.employee.toString(), toDto(r)]));
  const day = dayKindOf(dayKey, hr);
  const rows: RegisterRow[] = employees.map((e) => ({
    employeeId: e._id.toString(),
    employeeCode: e.employeeCode,
    fullName: e.fullName,
    designation: e.designation,
    record: byEmployee.get(e._id.toString()) ?? null,
  }));
  const counts = Object.fromEntries(Object.keys(ATTENDANCE_STATUS_LABELS).map((k) => [k, 0])) as Record<AttendanceStatus, number>;
  for (const r of rows) if (r.record) counts[r.record.status]++;
  return { dayKey, ...day, rows, counts, unmarked: rows.filter((r) => !r.record).length };
}

function assertNotFuture(dayKey: string, now = new Date()) {
  if (dayKey > dayKeyOf(now)) throw new BadRequestError("Attendance cannot be marked for a future date.", { date: ["Choose today or an earlier date"] });
}

async function assertEmployedOn(employeeId: Types.ObjectId, date: Date) {
  const employee = await EmployeeModel.findById(employeeId).select("fullName joiningDate exitDate").lean();
  if (!employee) throw new NotFoundError("Employee");
  if (date < employee.joiningDate || (employee.exitDate && date > employee.exitDate)) {
    throw new BadRequestError(`${employee.fullName} was not employed on that date.`, { date: ["Outside the employment period"] });
  }
  return employee;
}

const snapshot = (r: AttendanceDoc | { toObject(): AttendanceDoc }) => {
  const d = "toObject" in r ? r.toObject() : r;
  return {
    status: d.status,
    checkInAt: d.checkInAt ?? null,
    checkOutAt: d.checkOutAt ?? null,
    workedMinutes: d.workedMinutes ?? 0,
    lateMinutes: d.lateMinutes ?? 0,
    earlyLeaveMinutes: d.earlyLeaveMinutes ?? 0,
    overtimeMinutes: d.overtimeMinutes ?? 0,
    notes: d.notes ?? "",
    source: d.source,
  };
};

/**
 * Admin entry or correction. Times are IST wall-clock on that day; late,
 * early and overtime minutes are recomputed from the HR settings. Changing
 * an existing record needs a reason, and the previous values are kept.
 */
export async function markAttendance(user: SessionUser, input: MarkAttendanceData, now = new Date()) {
  requireManage(user);
  await connectToDatabase();
  assertNotFuture(input.date, now);
  const employeeId = toObjectId(input.employee, "Employee");
  const date = parseDateInputIST(input.date);
  const employee = await assertEmployedOn(employeeId, date);
  const { hr } = await getAccountsSettings();
  const kind = dayKindOf(input.date, hr).kind;

  const worked = input.status === "present" || input.status === "half_day";
  if (!worked && (input.checkIn || input.checkOut)) {
    throw new BadRequestError("Times can only be entered for present or half-day records.", { checkIn: ["Clear the times or change the status"] });
  }
  if (input.status === "leave") {
    throw new BadRequestError("Leave days come from approved leave requests. Apply and approve leave instead.", { status: ["Use Leave Management"] });
  }
  const checkInAt = input.checkIn ? istDateTime(input.date, input.checkIn) : null;
  const checkOutAt = input.checkOut ? istDateTime(input.date, input.checkOut) : null;
  const timings = checkInAt ? computeTimings(checkInAt, checkOutAt, hr) : null;
  const values = {
    status: input.status,
    checkInAt: checkInAt ?? undefined,
    checkOutAt: checkOutAt ?? undefined,
    workedMinutes: timings?.workedMinutes ?? 0,
    lateMinutes: timings?.lateMinutes ?? 0,
    earlyLeaveMinutes: timings && kind === "working" ? timings.earlyLeaveMinutes : 0,
    overtimeMinutes: timings?.overtimeMinutes ?? 0,
    notes: input.notes,
    updatedBy: new Types.ObjectId(user.id),
  };

  const existing = await AttendanceModel.findOne({ employee: employeeId, date });
  if (!existing) {
    const created = await AttendanceModel.create({ employee: employeeId, date, source: "admin", ...values });
    await logActivity({
      actor: user,
      action: "attendance.marked",
      entityType: "attendance",
      entityId: employeeId,
      entityLabel: employee.fullName,
      message: `Marked ${ATTENDANCE_STATUS_LABELS[input.status]} for ${input.date}`,
    });
    return { id: created._id.toString(), corrected: false };
  }

  if (existing.source === "leave" && existing.leaveRequest) {
    throw new ConflictError("This day is covered by approved leave. Cancel the leave request to change it.");
  }
  if (!input.reason) {
    throw new BadRequestError("Give a reason for correcting this record.", { reason: ["A reason is required for corrections"] });
  }
  const previous = snapshot(existing);
  existing.set({ ...values, source: "admin" });
  existing.corrections.push({ at: new Date(), by: new Types.ObjectId(user.id), byName: user.name, reason: input.reason, previous });
  await existing.save();
  await logActivity({
    actor: user,
    action: "attendance.corrected",
    entityType: "attendance",
    entityId: employeeId,
    entityLabel: employee.fullName,
    message: `Corrected ${input.date} from ${ATTENDANCE_STATUS_LABELS[previous.status as AttendanceStatus]} to ${ATTENDANCE_STATUS_LABELS[input.status]}: ${input.reason}`,
    sensitive: true,
    meta: { date: input.date, from: previous.status, to: input.status },
  });
  return { id: existing._id.toString(), corrected: true };
}

/** Marks every listed employee without a record for the day. Existing records are left alone. */
export async function bulkMarkAttendance(user: SessionUser, input: BulkAttendanceData, now = new Date()) {
  requireManage(user);
  await connectToDatabase();
  assertNotFuture(input.date, now);
  const date = parseDateInputIST(input.date);
  const onBooks = await employeesOnDay(date);
  const allowed = new Set(onBooks.map((e) => e._id.toString()));
  const ids = [...new Set(input.employees)].filter((id) => allowed.has(id));
  return withTransaction(async (session) => {
    const existing = await AttendanceModel.find({ date, employee: { $in: ids } }).select("employee").session(session).lean();
    const have = new Set(existing.map((e) => e.employee.toString()));
    const toCreate = ids.filter((id) => !have.has(id));
    if (toCreate.length) {
      await AttendanceModel.insertMany(
        toCreate.map((id) => ({ employee: id, date, status: input.status, source: "admin", updatedBy: user.id })),
        { session },
      );
    }
    await logActivity(
      {
        actor: user,
        action: "attendance.bulk_marked",
        entityType: "attendance",
        message: `Marked ${toCreate.length} employee(s) ${ATTENDANCE_STATUS_LABELS[input.status]} for ${input.date}`,
      },
      session,
    );
    return { created: toCreate.length, skipped: ids.length - toCreate.length };
  });
}

// ── Month views ─────────────────────────────────────────────────────────

export type CalendarDay = {
  key: string;
  day: number;
  weekday: number;
  kind: DayKind;
  holidayName: string | null;
  future: boolean;
  employed: boolean;
  record: AttendanceRecordDto | null;
  leaveType: string | null;
  halfDayLeave: boolean;
};

export async function employeeAttendanceMonth(user: SessionUser, requestedEmployeeId: string | null, month: string, now = new Date()) {
  await connectToDatabase();
  const scope = await resolveEmployeeScope(user, "attendance:manage", requestedEmployeeId);
  const employee = await EmployeeModel.findById(scope.employeeId).select("employeeCode fullName designation department joiningDate exitDate isActive").lean();
  if (!employee) throw new NotFoundError("Employee");
  const { hr } = await getAccountsSettings();
  const { start, end } = monthBounds(month);
  const records = (await AttendanceModel.find({ employee: employee._id, date: { $gte: start, $lte: end } }).lean()) as AttendanceDoc[];
  const leaveIds = records.map((r) => r.leaveRequest).filter(Boolean);
  const leaves = leaveIds.length ? await LeaveRequestModel.find({ _id: { $in: leaveIds } }).select("type halfDay").lean() : [];
  const leaveById = new Map(leaves.map((l) => [l._id.toString(), l]));
  const byDay = new Map(records.map((r) => [dayKeyOf(r.date), toDto(r)]));
  const todayKey = dayKeyOf(now);
  const joiningKey = dayKeyOf(employee.joiningDate);
  const exitKey = employee.exitDate ? dayKeyOf(employee.exitDate) : null;

  const days: CalendarDay[] = monthDays(month).map((d) => {
    const record = byDay.get(d.key) ?? null;
    const leave = record?.leaveRequestId ? leaveById.get(record.leaveRequestId) : undefined;
    const kind = dayKindOf(d.key, hr);
    return {
      key: d.key,
      day: d.day,
      weekday: d.weekday,
      kind: kind.kind,
      holidayName: kind.holidayName,
      future: d.key > todayKey,
      employed: d.key >= joiningKey && (!exitKey || d.key <= exitKey),
      record,
      leaveType: leave?.type ?? null,
      halfDayLeave: Boolean(leave?.halfDay),
    };
  });
  const summary = (await monthlyAttendanceSummaries([employee._id], month, { now, settings: hr })).get(employee._id.toString())!;
  return {
    employee: {
      id: employee._id.toString(),
      employeeCode: employee.employeeCode,
      fullName: employee.fullName,
      designation: employee.designation,
      department: employee.department,
    },
    self: scope.self,
    month,
    days,
    summary,
  };
}

export type MonthlyReportRow = {
  employeeId: string;
  employeeCode: string;
  fullName: string;
  department: string;
  summary: AttendanceMonthSummary;
};

/** Employee-wise attendance totals for a month (everyone on the books at some point in it). */
export async function monthlyAttendanceReport(user: SessionUser, month: string, now = new Date()): Promise<MonthlyReportRow[]> {
  requireManage(user);
  await connectToDatabase();
  const { start, end } = monthBounds(month);
  const employees = await EmployeeModel.find({
    joiningDate: { $lte: end },
    $or: [{ exitDate: null }, { exitDate: { $gte: start } }],
  })
    .select("employeeCode fullName department")
    .sort({ fullName: 1 })
    .lean();
  const summaries = await monthlyAttendanceSummaries(
    employees.map((e) => e._id),
    month,
    { now },
  );
  return employees.map((e) => ({
    employeeId: e._id.toString(),
    employeeCode: e.employeeCode,
    fullName: e.fullName,
    department: e.department,
    summary: summaries.get(e._id.toString())!,
  }));
}

export const ATTENDANCE_SORTS = ["date"] as const;

export type AttendanceHistoryRow = AttendanceRecordDto & { employeeName: string; employeeCode: string };

/** Attendance records, newest first. Without attendance:manage only the user's own. */
export async function attendanceHistory(
  user: SessionUser,
  params: ListParams,
  filters: { employee?: string; status?: AttendanceStatus; from?: Date; to?: Date; corrected?: boolean } = {},
): Promise<Paginated<AttendanceHistoryRow>> {
  await connectToDatabase();
  const scope = hasPermission(user, "attendance:manage")
    ? filters.employee && Types.ObjectId.isValid(filters.employee)
      ? { employee: new Types.ObjectId(filters.employee) }
      : {}
    : { employee: new Types.ObjectId((await resolveEmployeeScope(user, "attendance:manage")).employeeId) };
  const base: Record<string, unknown> = {};
  if (filters.status) base.status = filters.status;
  if (filters.corrected) base["corrections.0"] = { $exists: true };
  if (filters.from || filters.to) base.date = { ...(filters.from ? { $gte: filters.from } : {}), ...(filters.to ? { $lte: filters.to } : {}) };
  let search: Record<string, unknown> = {};
  if (params.q) {
    const re = new RegExp(escapeRegex(params.q), "i");
    if (hasPermission(user, "attendance:manage")) {
      const matches = await EmployeeModel.find({ $or: [{ fullName: re }, { employeeCode: re }] }).select("_id").limit(200).lean();
      search = { $or: [{ employee: { $in: matches.map((m) => m._id) } }, { notes: re }] };
    } else {
      search = { notes: re };
    }
  }
  const filter = andFilters(scope, base, search);
  const [docs, total] = await Promise.all([
    AttendanceModel.find(filter).sort({ date: params.dir === "asc" ? 1 : -1, _id: -1 }).skip(skipFor(params)).limit(params.pageSize).lean(),
    AttendanceModel.countDocuments(filter),
  ]);
  const employees = await EmployeeModel.find({ _id: { $in: [...new Set(docs.map((d) => d.employee.toString()))] } })
    .select("fullName employeeCode")
    .lean();
  const byId = new Map(employees.map((e) => [e._id.toString(), e]));
  return paginated(
    (docs as AttendanceDoc[]).map((d) => ({
      ...toDto(d),
      employeeName: byId.get(d.employee.toString())?.fullName ?? "",
      employeeCode: byId.get(d.employee.toString())?.employeeCode ?? "",
    })),
    total,
    params,
  );
}

/** Today's headline numbers for the register (present, absent, on leave, not marked). */
export async function todayCounts(now = new Date()) {
  await connectToDatabase();
  const date = parseDateInputIST(dayKeyOf(now));
  const [onBooks, rows] = await Promise.all([
    EmployeeModel.countDocuments({ isActive: true, status: { $in: WORKING_EMPLOYMENT_STATUSES }, joiningDate: { $lte: date } }),
    AttendanceModel.aggregate<{ _id: AttendanceStatus; count: number }>([{ $match: { date } }, { $group: { _id: "$status", count: { $sum: 1 } } }]),
  ]);
  const counts = Object.fromEntries(rows.map((r) => [r._id, r.count])) as Partial<Record<AttendanceStatus, number>>;
  const marked = rows.reduce((t, r) => t + r.count, 0);
  return { onBooks, counts, unmarked: Math.max(0, onBooks - marked) };
}
