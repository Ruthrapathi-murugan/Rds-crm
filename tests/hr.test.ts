import { beforeEach, describe, expect, it } from "vitest";
import { ConflictError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { employeeFormSchema } from "@/lib/validations/employee";
import { leaveApplySchema, leaveReviewSchema } from "@/lib/validations/leave";
import { markAttendanceSchema } from "@/lib/validations/attendance";
import { AttendanceModel } from "@/models/attendance";
import { SalaryStructureModel } from "@/models/salary-structure";
import { employeeAttendanceMonth, markAttendance, punch } from "@/services/hr/attendance.service";
import { createEmployee, getEmployee, listEmployees, setEmployeeActive, updateEmployee } from "@/services/hr/employee.service";
import { applyLeave, cancelLeave, countLeaveDays, getLeaveBalances, listLeaves, reviewLeave } from "@/services/hr/leave.service";
import { createTestUser, resetDatabase } from "./helpers";

beforeEach(resetDatabase);

const ist = (dayTime: string) => new Date(`${dayTime}:00+05:30`);

function employeeInput(overrides: Record<string, unknown> = {}) {
  return employeeFormSchema.parse({
    fullName: "Priya Raman",
    mobile: "9876543210",
    designation: "Web Developer",
    department: "Development",
    employmentType: "full_time",
    joiningDate: "2026-01-05",
    status: "active",
    salary: { basic: "20000", allowances: [{ name: "HRA", amount: "5000" }], deductions: [], effectiveFrom: "" },
    ...overrides,
  });
}

async function setup() {
  const hr = await createTestUser("hr_manager");
  const staffA = await createTestUser("staff");
  const staffB = await createTestUser("staff");
  const a = await createEmployee(hr, employeeInput({ user: staffA.id }));
  const b = await createEmployee(hr, employeeInput({ fullName: "Karthik S", mobile: "9876500000", user: staffB.id }));
  return { hr, staffA, staffB, a, b };
}

describe("employees", () => {
  it("assigns IDs and versions the salary structure only when it changes", async () => {
    const hr = await createTestUser("hr_manager");
    const created = await createEmployee(hr, employeeInput());
    expect(created.employeeCode).toMatch(/^EMP-\d{5}$/);
    expect(await SalaryStructureModel.countDocuments({ employee: created.id })).toBe(1);

    // Same figures → no new version.
    await updateEmployee(hr, created.id, employeeInput());
    expect(await SalaryStructureModel.countDocuments({ employee: created.id })).toBe(1);

    // Revision from a new date → second version; history kept.
    await updateEmployee(hr, created.id, employeeInput({ salary: { basic: "24000", allowances: [{ name: "HRA", amount: "5000" }], deductions: [], effectiveFrom: "2026-06-01" } }));
    const detail = await getEmployee(hr, created.id);
    expect(detail?.salary?.history).toHaveLength(2);
    expect(detail?.salary?.current?.basicPaise).toBe(24_000_00);
    expect(detail?.salary?.current?.grossPaise).toBe(29_000_00);
  });

  it("hides salaries from users without payroll access and blocks writes without hr:write", async () => {
    const hr = await createTestUser("hr_manager");
    const accountant = await createTestUser("accountant");
    const { id } = await createEmployee(hr, employeeInput());
    const asAccountant = await getEmployee({ ...accountant, permissions: accountant.permissions.filter((p) => p !== "payroll:read") }, id);
    expect(asAccountant?.salary).toBeNull();
    await expect(createEmployee(accountant, employeeInput())).rejects.toBeInstanceOf(ForbiddenError);
    const staff = await createTestUser("staff");
    await expect(listEmployees(staff, { page: 1, pageSize: 20, q: "", sort: "fullName", dir: "asc" })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("links a login to at most one employee and deactivates with an exit date", async () => {
    const hr = await createTestUser("hr_manager");
    const staff = await createTestUser("staff");
    const { id } = await createEmployee(hr, employeeInput({ user: staff.id }));
    await expect(createEmployee(hr, employeeInput({ mobile: "9000000000", user: staff.id }))).rejects.toBeInstanceOf(ConflictError);
    await setEmployeeActive(hr, id, { action: "deactivate", status: "resigned", exitDate: ist("2026-10-31T00:00"), reason: "Moved city" });
    const detail = await getEmployee(hr, id);
    expect(detail).toMatchObject({ isActive: false, status: "resigned" });
    await setEmployeeActive(hr, id, { action: "reactivate" });
    expect((await getEmployee(hr, id))?.isActive).toBe(true);
  });
});

describe("attendance", () => {
  it("self check-in computes late minutes; check-out computes early departure and status", async () => {
    const { staffA } = await setup();
    const checkIn = await punch(staffA, "check_in", ist("2026-11-02T09:45"));
    expect(checkIn.lateMinutes).toBe(15);
    await expect(punch(staffA, "check_in", ist("2026-11-02T09:50"))).rejects.toBeInstanceOf(ConflictError);
    const out = await punch(staffA, "check_out", ist("2026-11-02T18:00"));
    expect(out).toMatchObject({ workedMinutes: 495, status: "present" });
    const record = await AttendanceModel.findOne({}).lean();
    expect(record).toMatchObject({ lateMinutes: 15, earlyLeaveMinutes: 30, source: "self" });
  });

  it("staff see only their own attendance", async () => {
    const { staffA, a, b } = await setup();
    const own = await employeeAttendanceMonth(staffA, null, "2026-11", ist("2026-11-10T12:00"));
    expect(own.employee.id).toBe(a.id);
    await expect(employeeAttendanceMonth(staffA, b.id, "2026-11")).rejects.toBeInstanceOf(NotFoundError);
    const unlinked = await createTestUser("staff");
    await expect(employeeAttendanceMonth(unlinked, null, "2026-11")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      markAttendance(staffA, markAttendanceSchema.parse({ employee: a.id, date: "2026-11-02", status: "present" })),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("corrections need a reason and keep the previous values", async () => {
    const { hr, a } = await setup();
    const now = ist("2026-11-10T12:00");
    await markAttendance(hr, markAttendanceSchema.parse({ employee: a.id, date: "2026-11-03", status: "absent" }), now);
    await expect(
      markAttendance(hr, markAttendanceSchema.parse({ employee: a.id, date: "2026-11-03", status: "present", checkIn: "09:30", checkOut: "18:30" }), now),
    ).rejects.toThrow(/reason/);
    const result = await markAttendance(
      hr,
      markAttendanceSchema.parse({ employee: a.id, date: "2026-11-03", status: "present", checkIn: "09:50", checkOut: "19:40", reason: "Forgot to check in" }),
      now,
    );
    expect(result.corrected).toBe(true);
    const record = await AttendanceModel.findOne({ employee: a.id }).lean();
    expect(record?.corrections).toHaveLength(1);
    expect(record?.corrections[0].previous).toMatchObject({ status: "absent" });
    expect(record).toMatchObject({ status: "present", lateMinutes: 20, overtimeMinutes: 70 });
    // Future dates are refused.
    await expect(markAttendance(hr, markAttendanceSchema.parse({ employee: a.id, date: "2026-11-20", status: "present" }), now)).rejects.toThrow(/future/);
  });
});

describe("leave", () => {
  const hrDays = { weeklyOffDays: [0], holidays: [{ date: "2026-11-09", name: "Festival" }] };

  it("counts working days only", () => {
    // Fri 6 – Tue 10 Nov 2026: Sunday 8 is a weekly off and Monday 9 a holiday.
    expect(countLeaveDays("2026-11-06", "2026-11-10", false, hrDays)).toBe(3);
    expect(countLeaveDays("2026-11-06", "2026-11-06", true, hrDays)).toBe(0.5);
    expect(countLeaveDays("2026-11-08", "2026-11-09", false, hrDays)).toBe(0);
  });

  it("enforces balance and rejects overlapping requests", async () => {
    const { staffA, staffB, a } = await setup();
    // Default casual quota is 12 days; 2–17 Nov has 14 working days (two Sundays).
    await expect(
      applyLeave(staffA, leaveApplySchema.parse({ type: "casual", fromDate: "2026-11-02", toDate: "2026-11-17", reason: "Trip" })),
    ).rejects.toThrow(/Not enough casual leave/);
    const first = await applyLeave(staffA, leaveApplySchema.parse({ type: "casual", fromDate: "2026-11-02", toDate: "2026-11-04", reason: "Family function" }));
    expect(first.days).toBe(3);
    await expect(
      applyLeave(staffA, leaveApplySchema.parse({ type: "sick", fromDate: "2026-11-04", toDate: "2026-11-05", reason: "Fever" })),
    ).rejects.toBeInstanceOf(ConflictError);
    // Staff cannot apply for someone else.
    await expect(
      applyLeave(staffB, leaveApplySchema.parse({ employee: a.id, type: "sick", fromDate: "2026-11-20", toDate: "2026-11-20", reason: "x" })),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const balances = await getLeaveBalances(staffA, null, ist("2026-11-10T12:00"));
    expect(balances.balances.find((b) => b.type === "casual")).toMatchObject({ quota: 12, used: 0, pending: 3, available: 9 });
    // Staff only list their own requests.
    const listB = await listLeaves(staffB, { page: 1, pageSize: 20, q: "", sort: "fromDate", dir: "desc" });
    expect(listB.total).toBe(0);
  });

  it("approval writes leave attendance; cancellation removes it", async () => {
    const { hr, staffA, a } = await setup();
    const leave = await applyLeave(staffA, leaveApplySchema.parse({ type: "paid", fromDate: "2026-11-06", toDate: "2026-11-09", reason: "Vacation" }));
    expect(leave.days).toBe(3); // Fri 6, Sat 7, Mon 9 — Sunday 8 is the default weekly off
    await expect(reviewLeave(staffA, leave.id, leaveReviewSchema.parse({ decision: "approve" }))).rejects.toBeInstanceOf(ForbiddenError);
    const approved = await reviewLeave(hr, leave.id, leaveReviewSchema.parse({ decision: "approve" }));
    expect(approved).toMatchObject({ status: "approved", attendanceDays: leave.days });
    expect(await AttendanceModel.countDocuments({ employee: a.id, status: "leave", source: "leave" })).toBe(leave.days);
    const balances = await getLeaveBalances(staffA, null, ist("2026-11-10T12:00"));
    expect(balances.balances.find((b) => b.type === "paid")).toMatchObject({ used: leave.days, pending: 0 });

    // Staff cannot cancel approved leave; HR can, which clears the attendance days.
    await expect(cancelLeave(staffA, leave.id)).rejects.toBeInstanceOf(ForbiddenError);
    const cancelled = await cancelLeave(hr, leave.id);
    expect(cancelled.removedAttendance).toBe(leave.days);
    expect(await AttendanceModel.countDocuments({ employee: a.id })).toBe(0);
  });

  it("refuses approval when the employee already checked in on a leave day", async () => {
    const { hr, staffA } = await setup();
    await punch(staffA, "check_in", ist("2026-11-12T09:30"));
    const leave = await applyLeave(staffA, leaveApplySchema.parse({ type: "sick", fromDate: "2026-11-12", toDate: "2026-11-12", reason: "Went home ill" }));
    await expect(reviewLeave(hr, leave.id, leaveReviewSchema.parse({ decision: "approve" }))).rejects.toThrow(/already checked in/);
    const rejected = await reviewLeave(hr, leave.id, leaveReviewSchema.parse({ decision: "reject", note: "Worked that day" }));
    expect(rejected.status).toBe("rejected");
  });
});
