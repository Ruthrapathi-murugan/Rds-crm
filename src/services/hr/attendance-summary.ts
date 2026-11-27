import "server-only";
import { Types, type ClientSession } from "mongoose";
import type { AttendanceStatus, LeaveType } from "@/lib/constants";
import { summarizeMonth, type AttendanceMonthSummary, type DayRecord } from "@/lib/hr/attendance-calc";
import { dayKeyOf, monthBounds } from "@/lib/hr/calendar";
import { connectToDatabase } from "@/lib/mongodb";
import { AttendanceModel } from "@/models/attendance";
import { EmployeeModel } from "@/models/employee";
import { LeaveRequestModel } from "@/models/leave-request";
import { getAccountsSettings, type HrSettings } from "../accounts/settings.service";

/**
 * Monthly attendance totals per employee, used by the attendance screens,
 * reports and payroll. One query each for employees, attendance and the
 * leave requests behind "leave" days.
 */
export async function monthlyAttendanceSummaries(
  employeeIds: (string | Types.ObjectId)[],
  month: string,
  options: { now?: Date; settings?: HrSettings; session?: ClientSession } = {},
): Promise<Map<string, AttendanceMonthSummary>> {
  await connectToDatabase();
  const ids = employeeIds.map((id) => new Types.ObjectId(String(id)));
  const result = new Map<string, AttendanceMonthSummary>();
  if (ids.length === 0) return result;

  const hr = options.settings ?? (await getAccountsSettings(options.session)).hr;
  const { start, end } = monthBounds(month);
  // Sequential: a transaction session cannot run operations concurrently.
  const employees = await EmployeeModel.find({ _id: { $in: ids } }).select("joiningDate exitDate").session(options.session ?? null).lean();
  const records = await AttendanceModel.find({ employee: { $in: ids }, date: { $gte: start, $lte: end } })
    .select("employee date status lateMinutes overtimeMinutes leaveRequest")
    .session(options.session ?? null)
    .lean();
  const leaveIds = [...new Set(records.map((r) => r.leaveRequest?.toString()).filter(Boolean))] as string[];
  const leaves = leaveIds.length
    ? await LeaveRequestModel.find({ _id: { $in: leaveIds } }).select("type halfDay").session(options.session ?? null).lean()
    : [];
  const leaveById = new Map(leaves.map((l) => [l._id.toString(), l]));

  const byEmployee = new Map<string, DayRecord[]>();
  for (const r of records) {
    const leave = r.leaveRequest ? leaveById.get(r.leaveRequest.toString()) : undefined;
    const list = byEmployee.get(r.employee.toString()) ?? [];
    list.push({
      dateKey: dayKeyOf(r.date),
      status: r.status as AttendanceStatus,
      lateMinutes: r.lateMinutes ?? 0,
      overtimeMinutes: r.overtimeMinutes ?? 0,
      leave: leave ? { type: leave.type as LeaveType, fraction: leave.halfDay ? 0.5 : 1 } : null,
    });
    byEmployee.set(r.employee.toString(), list);
  }

  const todayKey = dayKeyOf(options.now ?? new Date());
  const holidays = new Set(hr.holidays.map((h) => h.date));
  for (const employee of employees) {
    result.set(
      employee._id.toString(),
      summarizeMonth(byEmployee.get(employee._id.toString()) ?? [], {
        month,
        weeklyOffDays: hr.weeklyOffDays,
        holidays,
        joiningKey: dayKeyOf(employee.joiningDate),
        exitKey: employee.exitDate ? dayKeyOf(employee.exitDate) : null,
        todayKey,
      }),
    );
  }
  return result;
}
