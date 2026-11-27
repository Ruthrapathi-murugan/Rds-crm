import type { Types } from "mongoose";
import { beforeEach, describe, expect, it } from "vitest";
import { monthDays } from "@/lib/hr/calendar";
import { calculatePayroll } from "@/lib/hr/payroll-calc";
import { advanceDisburseSchema, advanceRepaymentSchema, advanceRequestSchema, advanceReviewSchema } from "@/lib/validations/advance";
import { payslipAdjustSchema, salaryPaymentSchema } from "@/lib/validations/payroll";
import { AttendanceModel } from "@/models/attendance";
import { EmployeeModel } from "@/models/employee";
import { JournalEntryModel } from "@/models/journal-entry";
import { LeaveRequestModel } from "@/models/leave-request";
import { PayslipModel } from "@/models/payslip";
import { SalaryAdvanceModel } from "@/models/salary-advance";
import { SalaryStructureModel } from "@/models/salary-structure";
import { systemAccountId } from "@/services/accounts/ledger.service";
import { ledgerAccountBalances } from "@/services/accounts/money-accounts";
import {
  cancelAdvance,
  disburseAdvance,
  getAdvance,
  listAdvances,
  repayAdvance,
  requestAdvance,
  reviewAdvance,
} from "@/services/hr/advance.service";
import {
  approvePayrollMonth,
  approvePayslip,
  cancelPayslip,
  deleteDraftPayslip,
  generatePayroll,
  getPayslip,
  ownPayslips,
  payrollMonth,
  recalculatePayslip,
  recordSalaryPayment,
  updatePayslipAdjustments,
} from "@/services/hr/payroll.service";
import { payslipPdf } from "@/services/hr/payslip-pdf.service";
import { createTestUser, resetDatabase } from "./helpers";

beforeEach(resetDatabase);

const MONTH = "2026-10"; // 31 days, Sundays 4/11/18/25 → 27 working days with the default Sunday weekly off

let code = 0;
async function createEmployee(createdBy: string, overrides: Record<string, unknown> = {}) {
  code += 1;
  return EmployeeModel.create({
    employeeCode: `EMP-T${code}`,
    fullName: `Employee ${code}`,
    mobile: "9876543210",
    designation: "Developer",
    department: "Web",
    joiningDate: new Date("2026-01-01T00:00:00+05:30"),
    bankDetails: { bankName: "SBI", accountNumber: "123456789012", ifsc: "SBIN0001234" },
    createdBy,
    ...overrides,
  });
}

async function addStructure(employeeId: Types.ObjectId, createdBy: string) {
  return SalaryStructureModel.create({
    employee: employeeId,
    effectiveFrom: new Date("2026-01-01T00:00:00+05:30"),
    basicPaise: 20_000_00,
    allowances: [{ name: "HRA", amountPaise: 6_000_00 }],
    deductions: [{ name: "Professional tax", amountPaise: 200_00 }],
    createdBy,
  });
}

/** Present every working day except: 5th absent, 6th half day, 7th unpaid leave, 8th with 2 h overtime. */
async function markOctober(employeeId: Types.ObjectId, createdBy: string) {
  const leave = await LeaveRequestModel.create({
    employee: employeeId,
    type: "unpaid",
    fromDate: new Date("2026-10-07T00:00:00+05:30"),
    toDate: new Date("2026-10-07T00:00:00+05:30"),
    days: 1,
    reason: "Personal",
    status: "approved",
    createdBy,
  });
  const docs = monthDays(MONTH)
    .filter((d) => d.weekday !== 0)
    .map((d) => ({
      employee: employeeId,
      date: d.date,
      status: d.day === 5 ? "absent" : d.day === 6 ? "half_day" : d.day === 7 ? "leave" : "present",
      leaveRequest: d.day === 7 ? leave._id : undefined,
      overtimeMinutes: d.day === 8 ? 120 : 0,
      source: "admin",
    }));
  await AttendanceModel.insertMany(docs);
}

async function balanceOf(key: string) {
  const [row] = await ledgerAccountBalances([await systemAccountId(key)]);
  return (row?.debitPaise ?? 0) - (row?.creditPaise ?? 0);
}

async function setup() {
  const admin = await createTestUser("admin");
  const staff = await createTestUser("staff");
  const employee = await createEmployee(admin.id, { user: staff.id });
  await addStructure(employee._id, admin.id);
  await markOctober(employee._id, admin.id);
  return { admin, staff, employee };
}

async function disbursedAdvance(admin: Awaited<ReturnType<typeof createTestUser>>, staff: Awaited<ReturnType<typeof createTestUser>>) {
  const { id } = await requestAdvance(staff, advanceRequestSchema.parse({ amount: "3000", reason: "Medical", monthlyDeduction: "1000", recoveryStartMonth: MONTH }));
  await reviewAdvance(admin, id, advanceReviewSchema.parse({ decision: "approve", approvedAmount: "3000", monthlyDeduction: "1000", recoveryStartMonth: MONTH }));
  await disburseAdvance(admin, id, advanceDisburseSchema.parse({ paidAt: "2026-10-03", method: "bank_transfer" }));
  return id;
}

describe("payroll generation", () => {
  it("calculates payslips from salary structure and attendance, and never duplicates", async () => {
    const { admin, employee } = await setup();
    const unstructured = await createEmployee(admin.id);

    const first = await generatePayroll(admin, MONTH);
    expect(first.created).toBe(1);
    expect(first.skipped).toEqual([expect.objectContaining({ employeeId: unstructured._id.toString() })]);

    const expected = calculatePayroll({
      basicPaise: 20_000_00,
      allowances: [{ name: "HRA", amountPaise: 6_000_00 }],
      structureDeductions: [{ name: "Professional tax", amountPaise: 200_00 }],
      extraDeductions: [],
      incentivesPaise: 0,
      bonusPaise: 0,
      advanceRecoveryPaise: 0,
      attendance: { workingDays: 27, absentDays: 1, halfDays: 1, unpaidLeaveDays: 1, notEmployedDays: 0, overtimeMinutes: 120 },
      rules: { fullDayMinutes: 480, overtimeEnabled: true, overtimeRateBps: 10_000 },
    });
    const payslip = await PayslipModel.findOne({ employee: employee._id }).lean();
    expect(payslip).toMatchObject({
      status: "draft",
      netPaise: expected.netPaise,
      grossEarningsPaise: expected.grossEarningsPaise,
      attendanceDeductionPaise: expected.attendanceDeductionPaise,
      leaveDeductionPaise: expected.leaveDeductionPaise,
      overtimePaise: expected.overtimePaise,
    });
    expect(payslip?.attendance).toMatchObject({ workingDays: 27, absentDays: 1, halfDays: 1, unpaidLeaveDays: 1, overtimeMinutes: 120 });

    const second = await generatePayroll(admin, MONTH);
    expect(second).toMatchObject({ created: 0, existing: 1 });
    expect(await PayslipModel.countDocuments({ month: MONTH })).toBe(1);
    // The unique index stops a second live payslip even if one is inserted directly.
    await expect(
      PayslipModel.create({ ...payslip, _id: undefined, payslipNumber: "PS-DUP" }),
    ).rejects.toThrow(/duplicate key/);
  });

  it("rejects future months and recomputes drafts from adjustments", async () => {
    const { admin } = await setup();
    await expect(generatePayroll(admin, "2099-01")).rejects.toThrow(/future/);
    await generatePayroll(admin, MONTH);
    const payslip = await PayslipModel.findOne().lean();
    const before = payslip!.netPaise!;
    await updatePayslipAdjustments(
      admin,
      payslip!._id.toString(),
      payslipAdjustSchema.parse({ incentives: "1500", bonus: "500", extraDeductions: [{ name: "Laptop damage", amount: "300" }], notes: "Diwali" }),
    );
    const updated = await getPayslip(admin, payslip!._id.toString());
    expect(updated?.netPaise).toBe(before + 1_500_00 + 500_00 - 300_00);
    expect(updated?.extraDeductions).toEqual([{ name: "Laptop damage", amountPaise: 300_00 }]);

    // Recalculate keeps adjustments.
    await recalculatePayslip(admin, payslip!._id.toString());
    expect((await getPayslip(admin, payslip!._id.toString()))?.netPaise).toBe(updated?.netPaise);
  });

  it("keeps one-off deductions through a recalculation where deductions were capped", async () => {
    const { admin, employee } = await setup();
    await generatePayroll(admin, MONTH);
    const id = (await PayslipModel.findOne().lean())!._id.toString();
    const laptop = { name: "Laptop damage", amountPaise: 300_00 };
    await updatePayslipAdjustments(admin, id, payslipAdjustSchema.parse({ extraDeductions: [{ name: "Laptop damage", amount: "300" }] }));

    // Whole month absent: gross is only the overtime pay, so deductions are capped.
    await AttendanceModel.updateMany({ employee: employee._id }, { $set: { status: "absent" }, $unset: { leaveRequest: 1 } });
    await recalculatePayslip(admin, id);
    const capped = (await getPayslip(admin, id))!;
    expect(capped.otherDeductionsPaise).toBe(capped.grossEarningsPaise);
    expect(capped.otherDeductionsPaise).toBeLessThan(200_00 + 300_00);
    expect(capped.extraDeductions).toEqual([laptop]);
    expect(capped.netPaise).toBe(0);

    // Attendance corrected: the one-off deduction applies in full again.
    await AttendanceModel.updateMany({ employee: employee._id }, { $set: { status: "present" } });
    await recalculatePayslip(admin, id);
    const restored = (await getPayslip(admin, id))!;
    expect(restored.extraDeductions).toEqual([laptop]);
    expect(restored.otherDeductions).toEqual([{ name: "Professional tax", amountPaise: 200_00 }, laptop]);
    expect(restored.grossEarningsPaise).toBe(restored.netPaise + restored.otherDeductionsPaise + restored.advanceRecoveryPaise);
  });
});

describe("approval, payment and cancellation", () => {
  it("approves with a balanced journal and advance recovery, then pays in parts", async () => {
    const { admin, staff } = await setup();
    const advanceId = await disbursedAdvance(admin, staff);
    await generatePayroll(admin, MONTH);
    const payslip = (await PayslipModel.findOne().lean())!;
    expect(payslip.advanceRecoveryPaise).toBe(1_000_00);

    await approvePayslip(admin, payslip._id.toString());
    const entry = await JournalEntryModel.findOne({ "source.type": "payslip", "source.event": "approved" }).lean();
    const dr = entry!.lines.reduce((t, l) => t + (l.debitPaise ?? 0), 0);
    const cr = entry!.lines.reduce((t, l) => t + (l.creditPaise ?? 0), 0);
    expect(dr).toBe(cr);
    expect(dr).toBe(payslip.grossEarningsPaise);
    expect(await balanceOf("salary_payable")).toBe(-payslip.netPaise!);
    expect(await balanceOf("payroll_deductions_payable")).toBe(-200_00);
    expect((await SalaryAdvanceModel.findById(advanceId).lean())?.recoveredPaise).toBe(1_000_00);
    expect(await balanceOf("employee_advances")).toBe(2_000_00);

    // Approving twice is impossible.
    await expect(approvePayslip(admin, payslip._id.toString())).rejects.toThrow(/not a draft/);

    const half = Math.floor(payslip.netPaise! / 2);
    await recordSalaryPayment(admin, payslip._id.toString(), salaryPaymentSchema.parse({ paidAt: "2026-11-01", amount: (half / 100).toFixed(2), method: "bank_transfer" }));
    expect((await PayslipModel.findById(payslip._id).lean())?.paymentStatus).toBe("partially_paid");
    await expect(
      recordSalaryPayment(admin, payslip._id.toString(), salaryPaymentSchema.parse({ paidAt: "2026-11-01", amount: "999999", method: "upi" })),
    ).rejects.toThrow(/still due/);
    const rest = payslip.netPaise! - half;
    await recordSalaryPayment(admin, payslip._id.toString(), salaryPaymentSchema.parse({ paidAt: "2026-11-02", amount: (rest / 100).toFixed(2), method: "upi" }));
    expect((await PayslipModel.findById(payslip._id).lean())?.paymentStatus).toBe("paid");
    expect(await balanceOf("salary_payable")).toBe(0);

    // Paid payslips cannot be cancelled.
    await expect(cancelPayslip(admin, payslip._id.toString(), "Wrong")).rejects.toThrow(/payments recorded/);
  });

  it("refuses cash payments beyond the cash balance", async () => {
    const { admin } = await setup();
    await generatePayroll(admin, MONTH);
    await approvePayrollMonth(admin, MONTH);
    const payslip = (await PayslipModel.findOne().lean())!;
    await expect(
      recordSalaryPayment(admin, payslip._id.toString(), salaryPaymentSchema.parse({ paidAt: "2026-11-01", amount: "100", method: "cash" })),
    ).rejects.toThrow(/available/);
  });

  it("cancelling an approved payslip reverses the ledger, restores the advance and allows regeneration", async () => {
    const { admin, staff } = await setup();
    const advanceId = await disbursedAdvance(admin, staff);
    await generatePayroll(admin, MONTH);
    const payslip = (await PayslipModel.findOne().lean())!;
    await approvePayslip(admin, payslip._id.toString());
    await cancelPayslip(admin, payslip._id.toString(), "Wrong attendance");

    expect(await balanceOf("salary_expense")).toBe(0);
    expect(await balanceOf("salary_payable")).toBe(0);
    const advance = await SalaryAdvanceModel.findById(advanceId).lean();
    expect(advance).toMatchObject({ recoveredPaise: 0, status: "disbursed" });
    expect(advance?.recoveries).toHaveLength(0);

    const again = await generatePayroll(admin, MONTH);
    expect(again.created).toBe(1);
    expect(await PayslipModel.countDocuments({ month: MONTH, status: "draft" })).toBe(1);

    const draft = (await PayslipModel.findOne({ status: "draft" }).lean())!;
    await deleteDraftPayslip(admin, draft._id.toString());
    expect(await PayslipModel.countDocuments({ status: "draft" })).toBe(0);
  });
});

describe("self-service and visibility", () => {
  it("staff see only their own approved payslips", async () => {
    const { admin, staff } = await setup();
    const otherStaff = await createTestUser("staff");
    await generatePayroll(admin, MONTH);
    const payslip = (await PayslipModel.findOne().lean())!;

    expect((await ownPayslips(staff)).rows).toHaveLength(0); // draft not visible
    expect(await getPayslip(staff, payslip._id.toString())).toBeNull();
    await approvePayslip(admin, payslip._id.toString());
    expect((await ownPayslips(staff)).rows).toHaveLength(1);
    expect(await getPayslip(staff, payslip._id.toString())).not.toBeNull();
    expect(await getPayslip(otherStaff, payslip._id.toString())).toBeNull();
    expect((await ownPayslips(otherStaff)).linked).toBe(false);
    // Own approved payslip renders as a PDF; someone else's does not.
    const pdf = await payslipPdf(staff, payslip._id.toString());
    expect(pdf.buffer.subarray(0, 5).toString()).toBe("%PDF-");
    await expect(payslipPdf(otherStaff, payslip._id.toString())).rejects.toThrow(/not found/);
    // No company payroll totals without payroll:read.
    expect((await payrollMonth(staff, MONTH)).rows).toHaveLength(0);
  });
});

describe("salary advances", () => {
  it("request → approve → disburse → payroll + direct recovery → settled, with ledger balances", async () => {
    const { admin, staff } = await setup();
    const id = await disbursedAdvance(admin, staff);
    expect(await balanceOf("employee_advances")).toBe(3_000_00);

    await generatePayroll(admin, MONTH);
    await approvePayrollMonth(admin, MONTH);
    expect((await getAdvance(staff, id))?.outstandingPaise).toBe(2_000_00);

    await expect(repayAdvance(admin, id, advanceRepaymentSchema.parse({ paidAt: "2026-11-05", amount: "2500", method: "upi" }))).rejects.toThrow(
      /outstanding/,
    );
    await repayAdvance(admin, id, advanceRepaymentSchema.parse({ paidAt: "2026-11-05", amount: "2000", method: "upi" }));
    const detail = await getAdvance(admin, id);
    expect(detail).toMatchObject({ status: "settled", outstandingPaise: 0, recoveredPaise: 3_000_00 });
    expect(detail?.recoveries.map((r) => r.kind)).toEqual(["payroll", "direct"]);
    expect(await balanceOf("employee_advances")).toBe(0);
  });

  it("enforces who may request, review and see advances", async () => {
    const { admin, staff } = await setup();
    const outsider = await createTestUser("staff");
    await expect(requestAdvance(outsider, advanceRequestSchema.parse({ amount: "100", reason: "x" }))).rejects.toThrow(/not linked/);

    const { id } = await requestAdvance(staff, advanceRequestSchema.parse({ amount: "500", reason: "Rent", monthlyDeduction: "500" }));
    const params = { page: 1, pageSize: 20, q: "", sort: "createdAt" as const, dir: "desc" as const };
    expect((await listAdvances(staff, params)).total).toBe(1);
    expect((await listAdvances(outsider, params)).total).toBe(0);
    expect(await getAdvance(outsider, id)).toBeNull();

    // Staff cannot file on someone else's behalf.
    const other = await createEmployee(admin.id);
    await expect(requestAdvance(staff, advanceRequestSchema.parse({ employee: other._id.toString(), amount: "100", reason: "x" }))).rejects.toThrow(
      /yourself/,
    );
    // Disbursing requires approval first; rejecting needs a reason.
    await expect(disburseAdvance(admin, id, advanceDisburseSchema.parse({ paidAt: "2026-11-01", method: "upi" }))).rejects.toThrow(/approved/);
    expect(() => advanceReviewSchema.parse({ decision: "reject" })).toThrow();
    await cancelAdvance(staff, id);
    expect((await SalaryAdvanceModel.findById(id).lean())?.status).toBe("cancelled");
  });
});
