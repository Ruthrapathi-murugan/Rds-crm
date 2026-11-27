import "server-only";
import { Types, type ClientSession } from "mongoose";
import {
  LEAVE_STATUS_LABELS,
  LEAVE_TYPE_LABELS,
  QUOTA_LEAVE_TYPES,
  type LeaveStatus,
  type LeaveType,
  type QuotaLeaveType,
} from "@/lib/constants";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { dayKeyOf, dayRange, leaveYearBounds } from "@/lib/hr/calendar";
import { escapeRegex, paginated, skipFor } from "@/lib/list-params";
import { connectToDatabase, withTransaction } from "@/lib/mongodb";
import { hasPermission } from "@/lib/permissions";
import { parseDateInputIST } from "@/lib/utils/date";
import type { LeaveApplyData } from "@/lib/validations/leave";
import { AttendanceModel } from "@/models/attendance";
import { EmployeeModel } from "@/models/employee";
import { LeaveRequestModel, type LeaveRequestDoc } from "@/models/leave-request";
import { UserModel } from "@/models/user";
import type { ListParams, Paginated, SessionUser } from "@/types";
import { getAccountsSettings, type HrSettings } from "../accounts/settings.service";
import { logActivity } from "../activity.service";
import { isoOrNull, userNames } from "../lookup.service";
import { notify } from "../notification.service";
import { andFilters, toObjectId } from "../scope";
import { getOwnEmployee, resolveEmployeeScope } from "./employee-access";

// ── Day counting and balances ───────────────────────────────────────────

/** Working days in a leave range (weekly offs and holidays excluded). */
export function leaveWorkingDays(fromKey: string, toKey: string, hr: Pick<HrSettings, "weeklyOffDays" | "holidays">): string[] {
  const holidays = new Set(hr.holidays.map((h) => h.date));
  return dayRange(fromKey, toKey)
    .filter((d) => !hr.weeklyOffDays.includes(d.weekday) && !holidays.has(d.key))
    .map((d) => d.key);
}

/** Days a leave application counts for: working days, or 0.5 for a half day. */
export function countLeaveDays(fromKey: string, toKey: string, halfDay: boolean, hr: Pick<HrSettings, "weeklyOffDays" | "holidays">) {
  const days = leaveWorkingDays(fromKey, toKey, hr).length;
  return halfDay ? Math.min(days, 1) * 0.5 : days;
}

export function quotaFor(type: QuotaLeaveType, hr: HrSettings) {
  return type === "casual" ? hr.casualLeaveQuota : type === "sick" ? hr.sickLeaveQuota : hr.paidLeaveQuota;
}

export type LeaveBalance = {
  type: LeaveType;
  label: string;
  /** null for unpaid leave, which has no quota. */
  quota: number | null;
  used: number;
  pending: number;
  available: number | null;
};

export type LeaveBalances = { yearLabel: string; fromKey: string; toKey: string; balances: LeaveBalance[] };

/** Balances for the leave year containing `refKey` (leave counted by its start date). */
export async function leaveBalances(
  employeeId: string | Types.ObjectId,
  refKey: string,
  hr: HrSettings,
  options: { excludeId?: Types.ObjectId; session?: ClientSession } = {},
): Promise<LeaveBalances> {
  const year = leaveYearBounds(refKey, hr.leaveYearStartMonth);
  const rows = await LeaveRequestModel.aggregate<{ _id: { type: LeaveType; status: LeaveStatus }; days: number }>([
    {
      $match: {
        employee: new Types.ObjectId(String(employeeId)),
        status: { $in: ["approved", "pending"] },
        fromDate: { $gte: parseDateInputIST(year.fromKey), $lte: parseDateInputIST(year.toKey) },
        ...(options.excludeId ? { _id: { $ne: options.excludeId } } : {}),
      },
    },
    { $group: { _id: { type: "$type", status: "$status" }, days: { $sum: "$days" } } },
  ]).session(options.session ?? null);
  const sum = (type: LeaveType, status: LeaveStatus) => rows.find((r) => r._id.type === type && r._id.status === status)?.days ?? 0;
  const balances: LeaveBalance[] = [
    ...QUOTA_LEAVE_TYPES.map((type) => {
      const quota = quotaFor(type, hr);
      const used = sum(type, "approved");
      const pending = sum(type, "pending");
      return { type, label: LEAVE_TYPE_LABELS[type], quota, used, pending, available: Math.max(0, quota - used - pending) };
    }),
    { type: "unpaid" as const, label: LEAVE_TYPE_LABELS.unpaid, quota: null, used: sum("unpaid", "approved"), pending: sum("unpaid", "pending"), available: null },
  ];
  return { yearLabel: year.label, fromKey: year.fromKey, toKey: year.toKey, balances };
}

export async function getLeaveBalances(user: SessionUser, requestedEmployeeId: string | null, now = new Date()) {
  await connectToDatabase();
  const scope = await resolveEmployeeScope(user, "leave:approve", requestedEmployeeId);
  const { hr } = await getAccountsSettings();
  return { employeeId: scope.employeeId, self: scope.self, ...(await leaveBalances(scope.employeeId, dayKeyOf(now), hr)) };
}

// ── Applying ────────────────────────────────────────────────────────────

async function assertOverlapFree(employeeId: Types.ObjectId, from: Date, to: Date, session?: ClientSession, excludeId?: Types.ObjectId) {
  const clash = await LeaveRequestModel.findOne({
    employee: employeeId,
    status: { $in: ["pending", "approved"] },
    fromDate: { $lte: to },
    toDate: { $gte: from },
    ...(excludeId ? { _id: { $ne: excludeId } } : {}),
  })
    .session(session ?? null)
    .lean();
  if (clash) {
    throw new ConflictError(
      `These dates overlap a ${LEAVE_STATUS_LABELS[clash.status as LeaveStatus].toLowerCase()} leave request (${dayKeyOf(clash.fromDate)} to ${dayKeyOf(clash.toDate)}).`,
    );
  }
}

function assertWithinBalance(balances: LeaveBalances, type: LeaveType, days: number) {
  if (type === "unpaid") return;
  const balance = balances.balances.find((b) => b.type === type)!;
  if ((balance.available ?? 0) < days) {
    throw new BadRequestError(
      `Not enough ${LEAVE_TYPE_LABELS[type].toLowerCase()}: ${balance.available} day(s) available in ${balances.yearLabel}, ${days} requested. Apply for unpaid leave for the rest.`,
      { type: [`Only ${balance.available} day(s) available`] },
    );
  }
}

export async function applyLeave(user: SessionUser, data: LeaveApplyData) {
  await connectToDatabase();
  let employeeId: Types.ObjectId;
  let onBehalf = false;
  if (data.employee) {
    const own = await getOwnEmployee(user);
    if (own?.id !== data.employee) {
      if (!hasPermission(user, "leave:approve")) throw new ForbiddenError("You can only apply for your own leave.");
      onBehalf = true;
    }
    employeeId = toObjectId(data.employee, "Employee");
  } else {
    const own = await getOwnEmployee(user);
    if (!own) throw new ForbiddenError("Your login is not linked to an employee record. Ask HR to link it.");
    employeeId = new Types.ObjectId(own.id);
  }
  const employee = await EmployeeModel.findById(employeeId).select("fullName isActive joiningDate exitDate user").lean();
  if (!employee) throw new NotFoundError("Employee");
  if (!employee.isActive) throw new ConflictError("Leave can only be applied for active employees.");

  const { hr } = await getAccountsSettings();
  const from = parseDateInputIST(data.fromDate);
  const to = parseDateInputIST(data.toDate);
  if (from < employee.joiningDate) throw new BadRequestError("Leave cannot start before the joining date.", { fromDate: ["Before the joining date"] });
  if (to.getTime() - from.getTime() > 180 * 86_400_000) {
    throw new BadRequestError("A single leave request can cover at most 180 days.", { toDate: ["Choose a shorter range"] });
  }
  const days = countLeaveDays(data.fromDate, data.toDate, data.halfDay, hr);
  if (days === 0) {
    throw new BadRequestError("The chosen dates are all weekly offs or holidays.", { fromDate: ["No working days in this range"] });
  }
  await assertOverlapFree(employeeId, from, to);
  assertWithinBalance(await leaveBalances(employeeId, data.fromDate, hr), data.type, days);

  const leave = await LeaveRequestModel.create({
    employee: employeeId,
    type: data.type,
    fromDate: from,
    toDate: to,
    halfDay: data.halfDay,
    days,
    reason: data.reason,
    status: "pending",
    createdBy: user.id,
  });
  await logActivity({
    actor: user,
    action: "leave.applied",
    entityType: "leave",
    entityId: leave._id,
    entityLabel: employee.fullName,
    message: `${onBehalf ? `Applied on behalf of ${employee.fullName} for` : "Applied for"} ${days} day(s) of ${LEAVE_TYPE_LABELS[data.type].toLowerCase()} (${data.fromDate}${data.toDate !== data.fromDate ? ` to ${data.toDate}` : ""})`,
  });
  // Let approvers know (in-app notifications; skipped for the applicant themself).
  const approvers = await UserModel.find({ isActive: true, role: { $in: ["super_admin", "admin", "hr_manager"] } }).select("_id").limit(20).lean();
  for (const approver of approvers) {
    await notify(
      approver._id,
      { type: "leave.applied", title: `Leave request: ${employee.fullName}`, message: `${days} day(s) from ${data.fromDate}`, link: "/accounts/leave?status=pending" },
      user,
    );
  }
  return { id: leave._id.toString(), days };
}

// ── Review and cancellation ─────────────────────────────────────────────

/**
 * Approves (writing a "leave" attendance record for each working day) or
 * rejects a pending request. Approval fails if the employee already checked
 * in on one of the days.
 */
export async function reviewLeave(user: SessionUser, id: string, input: { decision: "approve" | "reject"; note: string }) {
  if (!hasPermission(user, "leave:approve")) throw new ForbiddenError();
  await connectToDatabase();
  const leaveId = toObjectId(id, "Leave request");
  const { hr } = await getAccountsSettings();
  const own = await getOwnEmployee(user);

  const result = await withTransaction(async (session) => {
    const leave = await LeaveRequestModel.findById(leaveId).session(session);
    if (!leave) throw new NotFoundError("Leave request");
    if (leave.status !== "pending") throw new ConflictError(`This request is already ${LEAVE_STATUS_LABELS[leave.status as LeaveStatus].toLowerCase()}.`);
    if (own?.id === leave.employee.toString() && user.role !== "super_admin") {
      throw new ForbiddenError("You cannot approve or reject your own leave.");
    }
    const employee = await EmployeeModel.findById(leave.employee).select("fullName user").session(session).lean();
    const fromKey = dayKeyOf(leave.fromDate);
    const toKey = dayKeyOf(leave.toDate);
    let attendanceDays = 0;

    if (input.decision === "approve") {
      const balances = await leaveBalances(leave.employee, fromKey, hr, { excludeId: leave._id, session });
      assertWithinBalance(balances, leave.type as LeaveType, leave.days);
      const days = leaveWorkingDays(fromKey, toKey, hr).slice(0, leave.halfDay ? 1 : undefined);
      for (const key of days) {
        const date = parseDateInputIST(key);
        const existing = await AttendanceModel.findOne({ employee: leave.employee, date }).session(session);
        if (existing?.checkInAt) {
          throw new ConflictError(`${employee?.fullName ?? "The employee"} already checked in on ${key}. Correct that day first or change the leave dates.`);
        }
        if (existing) {
          existing.corrections.push({
            at: new Date(),
            by: new Types.ObjectId(user.id),
            byName: user.name,
            reason: "Replaced by approved leave",
            previous: { status: existing.status, source: existing.source, notes: existing.notes ?? "" },
          });
          existing.set({
            status: "leave",
            source: "leave",
            leaveRequest: leave._id,
            workedMinutes: 0,
            lateMinutes: 0,
            earlyLeaveMinutes: 0,
            overtimeMinutes: 0,
            updatedBy: user.id,
          });
          await existing.save({ session });
        } else {
          await AttendanceModel.create(
            [{ employee: leave.employee, date, status: "leave", source: "leave", leaveRequest: leave._id, updatedBy: user.id }],
            { session },
          );
        }
        attendanceDays++;
      }
    }

    leave.status = input.decision === "approve" ? "approved" : "rejected";
    leave.reviewedBy = new Types.ObjectId(user.id);
    leave.reviewedAt = new Date();
    leave.reviewNote = input.note;
    await leave.save({ session });
    await logActivity(
      {
        actor: user,
        action: input.decision === "approve" ? "leave.approved" : "leave.rejected",
        entityType: "leave",
        entityId: leave._id,
        entityLabel: employee?.fullName,
        message: `${input.decision === "approve" ? "Approved" : "Rejected"} ${leave.days} day(s) of ${LEAVE_TYPE_LABELS[leave.type as LeaveType].toLowerCase()} for ${employee?.fullName ?? "employee"} (${fromKey}${toKey !== fromKey ? ` to ${toKey}` : ""})${input.note ? `: ${input.note}` : ""}`,
        sensitive: true,
      },
      session,
    );
    return { id: leave._id.toString(), status: leave.status, attendanceDays, employeeUser: employee?.user ?? null };
  });

  await notify(
    result.employeeUser,
    { type: `leave.${result.status}`, title: `Your leave request was ${result.status}`, message: input.note || undefined, link: "/accounts/leave" },
    user,
  );
  return { id: result.id, status: result.status as LeaveStatus, attendanceDays: result.attendanceDays };
}

/**
 * Cancels a request. The employee may cancel their own pending request;
 * approvers may cancel pending or approved ones (removing the leave days
 * from attendance).
 */
export async function cancelLeave(user: SessionUser, id: string) {
  await connectToDatabase();
  const leaveId = toObjectId(id, "Leave request");
  const own = await getOwnEmployee(user);
  const approver = hasPermission(user, "leave:approve");

  return withTransaction(async (session) => {
    const leave = await LeaveRequestModel.findById(leaveId).session(session);
    if (!leave) throw new NotFoundError("Leave request");
    const isOwn = own?.id === leave.employee.toString();
    if (!isOwn && !approver) throw new NotFoundError("Leave request");
    if (leave.status === "approved" && !approver) throw new ForbiddenError("Ask HR to cancel approved leave.");
    if (leave.status !== "pending" && leave.status !== "approved") {
      throw new ConflictError(`This request is already ${LEAVE_STATUS_LABELS[leave.status as LeaveStatus].toLowerCase()}.`);
    }
    const wasApproved = leave.status === "approved";
    let removed = 0;
    if (wasApproved) {
      const res = await AttendanceModel.deleteMany({ leaveRequest: leave._id, source: "leave" }, { session });
      removed = res.deletedCount ?? 0;
    }
    leave.status = "cancelled";
    leave.cancelledAt = new Date();
    await leave.save({ session });
    const employee = await EmployeeModel.findById(leave.employee).select("fullName").session(session).lean();
    await logActivity(
      {
        actor: user,
        action: "leave.cancelled",
        entityType: "leave",
        entityId: leave._id,
        entityLabel: employee?.fullName,
        message: `Cancelled ${wasApproved ? "approved" : "pending"} leave ${dayKeyOf(leave.fromDate)}${leave.toDate.getTime() !== leave.fromDate.getTime() ? ` to ${dayKeyOf(leave.toDate)}` : ""}${removed ? ` and removed ${removed} attendance day(s)` : ""}`,
        sensitive: wasApproved,
      },
      session,
    );
    return { id: leave._id.toString(), removedAttendance: removed };
  });
}

// ── Lists ───────────────────────────────────────────────────────────────

export type LeaveRow = {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  type: LeaveType;
  fromDate: string;
  toDate: string;
  halfDay: boolean;
  days: number;
  reason: string;
  status: LeaveStatus;
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewNote: string;
  createdAt: string;
  isOwn: boolean;
};

export const LEAVE_SORTS = ["fromDate", "createdAt", "days"] as const;
export type LeaveSort = (typeof LEAVE_SORTS)[number];

export async function listLeaves(
  user: SessionUser,
  params: ListParams<LeaveSort>,
  filters: { status?: LeaveStatus; type?: LeaveType; employee?: string } = {},
): Promise<Paginated<LeaveRow>> {
  await connectToDatabase();
  const own = await getOwnEmployee(user);
  let scope: Record<string, unknown>;
  if (hasPermission(user, "leave:approve")) {
    scope = filters.employee && Types.ObjectId.isValid(filters.employee) ? { employee: new Types.ObjectId(filters.employee) } : {};
  } else if (own) {
    scope = { employee: new Types.ObjectId(own.id) };
  } else {
    return paginated([], 0, params);
  }
  const base: Record<string, unknown> = {};
  if (filters.status) base.status = filters.status;
  if (filters.type) base.type = filters.type;
  let search: Record<string, unknown> = {};
  if (params.q) {
    const re = new RegExp(escapeRegex(params.q), "i");
    const matches = hasPermission(user, "leave:approve")
      ? await EmployeeModel.find({ $or: [{ fullName: re }, { employeeCode: re }] }).select("_id").limit(200).lean()
      : [];
    search = { $or: [{ reason: re }, ...(matches.length ? [{ employee: { $in: matches.map((m) => m._id) } }] : [])] };
  }
  const filter = andFilters(scope, base, search);
  const sort: Record<string, 1 | -1> = { [params.sort]: params.dir === "asc" ? 1 : -1, _id: -1 };
  const [docs, total] = await Promise.all([
    LeaveRequestModel.find(filter).sort(sort).skip(skipFor(params)).limit(params.pageSize).lean(),
    LeaveRequestModel.countDocuments(filter),
  ]);
  const [employees, names] = await Promise.all([
    EmployeeModel.find({ _id: { $in: [...new Set(docs.map((d) => d.employee.toString()))] } }).select("fullName employeeCode").lean(),
    userNames(docs.map((d) => d.reviewedBy)),
  ]);
  const byId = new Map(employees.map((e) => [e._id.toString(), e]));
  return paginated(
    (docs as LeaveRequestDoc[]).map((d) => ({
      id: d._id.toString(),
      employeeId: d.employee.toString(),
      employeeName: byId.get(d.employee.toString())?.fullName ?? "",
      employeeCode: byId.get(d.employee.toString())?.employeeCode ?? "",
      type: d.type as LeaveType,
      fromDate: d.fromDate.toISOString(),
      toDate: d.toDate.toISOString(),
      halfDay: Boolean(d.halfDay),
      days: d.days,
      reason: d.reason,
      status: d.status as LeaveStatus,
      reviewedByName: d.reviewedBy ? (names.get(d.reviewedBy.toString()) ?? null) : null,
      reviewedAt: isoOrNull(d.reviewedAt),
      reviewNote: d.reviewNote ?? "",
      createdAt: d.createdAt.toISOString(),
      isOwn: own?.id === d.employee.toString(),
    })),
    total,
    params,
  );
}

export async function leaveStatusCounts(user: SessionUser): Promise<Record<LeaveStatus, number>> {
  await connectToDatabase();
  const own = await getOwnEmployee(user);
  const scope = hasPermission(user, "leave:approve") ? {} : own ? { employee: new Types.ObjectId(own.id) } : null;
  const counts = Object.fromEntries(Object.keys(LEAVE_STATUS_LABELS).map((k) => [k, 0])) as Record<LeaveStatus, number>;
  if (!scope) return counts;
  const rows = await LeaveRequestModel.aggregate<{ _id: LeaveStatus; count: number }>([{ $match: scope }, { $group: { _id: "$status", count: { $sum: 1 } } }]);
  for (const r of rows) counts[r._id] = r.count;
  return counts;
}
