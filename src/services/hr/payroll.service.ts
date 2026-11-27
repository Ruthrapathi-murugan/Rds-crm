import "server-only";
import { Types, type ClientSession } from "mongoose";
import { addDays } from "date-fns";
import {
  PAYMENT_METHOD_LABELS,
  type PaymentMethod,
  type PayslipStatus,
  type SalaryPaymentStatus,
} from "@/lib/constants";
import { BadRequestError, ConflictError, isDuplicateKeyError, NotFoundError } from "@/lib/errors";
import { formatMonthKey, monthBounds, monthKeyOf } from "@/lib/hr/calendar";
import { calculatePayroll, type SalaryComponent } from "@/lib/hr/payroll-calc";
import { escapeRegex } from "@/lib/list-params";
import { connectToDatabase, withTransaction } from "@/lib/mongodb";
import { hasPermission } from "@/lib/permissions";
import { startOfDayIST } from "@/lib/utils/date";
import { formatINR, sumPaise } from "@/lib/utils/money";
import type { PayMonthData, PayslipAdjustData, SalaryPaymentData } from "@/lib/validations/payroll";
import { EmployeeModel, type EmployeeDoc } from "@/models/employee";
import { FinancialAccountModel } from "@/models/financial-account";
import { PayslipModel, type PayslipDoc } from "@/models/payslip";
import { SalaryAdvanceModel } from "@/models/salary-advance";
import { SalaryStructureModel, type SalaryStructureDoc } from "@/models/salary-structure";
import type { SessionUser } from "@/types";
import { postJournal, reverseJournal, systemAccountIds } from "../accounts/ledger.service";
import { assertSufficientBalance, maskAccountNumber, resolveMoneyAccount } from "../accounts/money-accounts";
import { getAccountsSettings, type HrSettings } from "../accounts/settings.service";
import { logActivity } from "../activity.service";
import { isoOrNull, userNames } from "../lookup.service";
import { nextSimpleNumber } from "../numbering.service";
import { toObjectId } from "../scope";
import {
  allocateRecoveries,
  applyPayrollRecoveries,
  revertPayrollRecoveries,
  scheduledAdvanceRecoveries,
} from "./advance.service";
import { monthlyAttendanceSummaries } from "./attendance-summary";
import { getOwnEmployee } from "./employee-access";

/**
 * Monthly payroll. A payslip is generated as a draft from the employee's
 * salary structure and attendance, may be adjusted (incentives, bonus,
 * one-off deductions), is approved (posting salary expense to the ledger and
 * recovering advances) and is then paid in one or more payments.
 *
 * All totals come from `calculatePayroll()`; the client never sends amounts
 * other than incentives, bonus and one-off deductions.
 */

// ── DTOs ─────────────────────────────────────────────────────────────────

export type PayslipRow = {
  id: string;
  payslipNumber: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  designation: string;
  department: string;
  month: string;
  status: PayslipStatus;
  paymentStatus: SalaryPaymentStatus;
  workingDays: number;
  payableDays: number;
  grossEarningsPaise: number;
  totalDeductionsPaise: number;
  netPaise: number;
  paidPaise: number;
  duePaise: number;
};

export type PayslipDetail = PayslipRow & {
  employee: {
    joiningDate: string | null;
    pan: string;
    bankName: string;
    accountNumberMasked: string;
    ifsc: string;
  };
  attendance: {
    calendarDays: number;
    workingDays: number;
    payableDays: number;
    presentDays: number;
    halfDays: number;
    absentDays: number;
    paidLeaveDays: number;
    unpaidLeaveDays: number;
    holidays: number;
    weeklyOffs: number;
    notEmployedDays: number;
    lateDays: number;
    overtimeMinutes: number;
  };
  basicPaise: number;
  allowances: SalaryComponent[];
  allowancesPaise: number;
  incentivesPaise: number;
  bonusPaise: number;
  overtimePaise: number;
  attendanceDeductionPaise: number;
  leaveDeductionPaise: number;
  otherDeductions: SalaryComponent[];
  otherDeductionsPaise: number;
  /** One-off deductions (editable on a draft). */
  extraDeductions: SalaryComponent[];
  advanceRecoveryPaise: number;
  advanceRecoveries: { advanceId: string; advanceNumber: string; amountPaise: number }[];
  payments: {
    id: string;
    paidAt: string;
    amountPaise: number;
    method: PaymentMethod;
    methodLabel: string;
    accountName: string;
    reference: string;
    notes: string;
    createdByName: string | null;
  }[];
  notes: string;
  approvedByName: string | null;
  approvedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string;
  createdAt: string;
};

export type PayrollMonthSummary = {
  headcount: number;
  draft: number;
  approved: number;
  grossPaise: number;
  netPaise: number;
  paidPaise: number;
  pendingPaise: number;
  deductionsPaise: number;
  /** Employees working this month who have no payslip yet. */
  notGenerated: number;
};

// ── Helpers ──────────────────────────────────────────────────────────────

function toRow(d: PayslipDoc): PayslipRow {
  const net = d.netPaise ?? 0;
  const paid = d.paidPaise ?? 0;
  return {
    id: d._id.toString(),
    payslipNumber: d.payslipNumber,
    employeeId: d.employee.toString(),
    employeeCode: d.employeeSnapshot?.employeeCode ?? "",
    employeeName: d.employeeSnapshot?.fullName ?? "",
    designation: d.employeeSnapshot?.designation ?? "",
    department: d.employeeSnapshot?.department ?? "",
    month: d.month,
    status: d.status as PayslipStatus,
    paymentStatus: d.paymentStatus as SalaryPaymentStatus,
    workingDays: d.attendance?.workingDays ?? 0,
    payableDays: d.attendance?.payableDays ?? 0,
    grossEarningsPaise: d.grossEarningsPaise ?? 0,
    totalDeductionsPaise: d.totalDeductionsPaise ?? 0,
    netPaise: net,
    paidPaise: paid,
    duePaise: d.status === "approved" ? Math.max(0, net - paid) : 0,
  };
}

const components = (items: readonly { name: string; amountPaise: number }[] | undefined): SalaryComponent[] =>
  (items ?? []).map((i) => ({ name: i.name, amountPaise: i.amountPaise }));

/** Employees on the payroll at any point in the month. */
function workingInMonthFilter(month: string) {
  const { start, end } = monthBounds(month);
  return {
    joiningDate: { $lte: end },
    $or: [{ exitDate: { $gte: start } }, { exitDate: null, isActive: true }],
  };
}

async function structureFor(employeeId: Types.ObjectId | string, month: string, session?: ClientSession) {
  return SalaryStructureModel.findOne({ employee: new Types.ObjectId(String(employeeId)), effectiveFrom: { $lte: monthBounds(month).end } })
    .sort({ effectiveFrom: -1 })
    .session(session ?? null)
    .lean();
}

/** Every computed field of a payslip, from the structure, attendance, advances and the editable inputs. */
async function computePayslipFields(
  args: {
    employee: Pick<EmployeeDoc, "_id" | "employeeCode" | "fullName" | "designation" | "department" | "joiningDate" | "pan" | "bankDetails">;
    structure: SalaryStructureDoc;
    month: string;
    hr: HrSettings;
    incentivesPaise: number;
    bonusPaise: number;
    extraDeductions: SalaryComponent[];
  },
  session?: ClientSession,
) {
  const summaries = await monthlyAttendanceSummaries([args.employee._id], args.month, { settings: args.hr, session });
  const a = summaries.get(args.employee._id.toString());
  if (!a) throw new NotFoundError("Employee");
  const scheduled = await scheduledAdvanceRecoveries(args.employee._id, args.month, session);
  const result = calculatePayroll({
    basicPaise: args.structure.basicPaise,
    allowances: components(args.structure.allowances),
    structureDeductions: components(args.structure.deductions),
    extraDeductions: args.extraDeductions,
    incentivesPaise: args.incentivesPaise,
    bonusPaise: args.bonusPaise,
    advanceRecoveryPaise: sumPaise(scheduled.map((s) => s.amountPaise)),
    attendance: {
      workingDays: a.workingDays,
      absentDays: a.absentDays,
      halfDays: a.halfDays,
      unpaidLeaveDays: a.unpaidLeaveDays,
      notEmployedDays: a.notEmployedDays,
      overtimeMinutes: a.overtimeMinutes,
    },
    rules: { fullDayMinutes: args.hr.fullDayMinutes, overtimeEnabled: args.hr.overtimeEnabled, overtimeRateBps: args.hr.overtimeRateBps },
  });
  const bank = args.employee.bankDetails;
  return {
    fields: {
      salaryStructure: args.structure._id,
      employeeSnapshot: {
        employeeCode: args.employee.employeeCode,
        fullName: args.employee.fullName,
        designation: args.employee.designation,
        department: args.employee.department,
        joiningDate: args.employee.joiningDate,
        pan: args.employee.pan ?? "",
        bankName: bank?.bankName ?? "",
        accountNumber: bank?.accountNumber ?? "",
        ifsc: bank?.ifsc ?? "",
      },
      attendance: {
        calendarDays: a.calendarDays,
        workingDays: a.workingDays,
        payableDays: a.payableDays,
        presentDays: a.presentDays,
        halfDays: a.halfDays,
        absentDays: a.absentDays,
        paidLeaveDays: a.paidLeaveDays,
        unpaidLeaveDays: a.unpaidLeaveDays,
        holidays: a.holidays,
        weeklyOffs: a.weeklyOffs,
        notEmployedDays: a.notEmployedDays,
        lateDays: a.lateDays,
        overtimeMinutes: a.overtimeMinutes,
      },
      basicPaise: result.basicPaise,
      allowances: components(args.structure.allowances),
      allowancesPaise: result.allowancesPaise,
      incentivesPaise: result.incentivesPaise,
      bonusPaise: result.bonusPaise,
      overtimePaise: result.overtimePaise,
      attendanceDeductionPaise: result.attendanceDeductionPaise,
      leaveDeductionPaise: result.leaveDeductionPaise,
      // Stored separately so a one-off deduction survives even when this month's deductions are capped.
      extraDeductions: args.extraDeductions,
      otherDeductions: result.otherDeductions,
      otherDeductionsPaise: result.otherDeductionsPaise,
      advanceRecoveryPaise: result.advanceRecoveryPaise,
      advanceRecoveries: allocateRecoveries(scheduled, result.advanceRecoveryPaise),
      grossEarningsPaise: result.grossEarningsPaise,
      totalDeductionsPaise: result.totalDeductionsPaise,
      netPaise: result.netPaise,
    },
    warnings: result.warnings,
  };
}

function assertMonthNotFuture(month: string) {
  if (month > monthKeyOf(new Date())) throw new BadRequestError("Payroll cannot be generated for a future month.", { month: ["Choose this month or earlier"] });
}

// ── Reads ────────────────────────────────────────────────────────────────

export async function payrollMonth(
  user: SessionUser,
  month: string,
  filters: { status?: PayslipStatus; paymentStatus?: SalaryPaymentStatus; q?: string } = {},
): Promise<{ rows: PayslipRow[]; summary: PayrollMonthSummary }> {
  await connectToDatabase();
  if (!hasPermission(user, "payroll:read")) return { rows: [], summary: emptySummary() };
  const all = (await PayslipModel.find({ month }).sort({ "employeeSnapshot.fullName": 1 }).lean()) as PayslipDoc[];
  const live = all.filter((d) => d.status !== "cancelled");
  const workingCount = await EmployeeModel.countDocuments(workingInMonthFilter(month));
  const summary: PayrollMonthSummary = {
    headcount: live.length,
    draft: live.filter((d) => d.status === "draft").length,
    approved: live.filter((d) => d.status === "approved").length,
    grossPaise: sumPaise(live.map((d) => d.grossEarningsPaise ?? 0)),
    netPaise: sumPaise(live.map((d) => d.netPaise ?? 0)),
    paidPaise: sumPaise(live.map((d) => d.paidPaise ?? 0)),
    pendingPaise: sumPaise(live.filter((d) => d.status === "approved").map((d) => Math.max(0, (d.netPaise ?? 0) - (d.paidPaise ?? 0)))),
    deductionsPaise: sumPaise(live.map((d) => d.totalDeductionsPaise ?? 0)),
    notGenerated: Math.max(0, workingCount - new Set(live.map((d) => d.employee.toString())).size),
  };
  const re = filters.q ? new RegExp(escapeRegex(filters.q), "i") : null;
  const rows = all
    .filter((d) => (filters.status ? d.status === filters.status : d.status !== "cancelled"))
    .filter((d) => !filters.paymentStatus || (d.status === "approved" && d.paymentStatus === filters.paymentStatus))
    .filter(
      (d) =>
        !re ||
        re.test(d.employeeSnapshot?.fullName ?? "") ||
        re.test(d.employeeSnapshot?.employeeCode ?? "") ||
        re.test(d.employeeSnapshot?.department ?? "") ||
        re.test(d.payslipNumber),
    )
    .map(toRow);
  return { rows, summary };
}

function emptySummary(): PayrollMonthSummary {
  return { headcount: 0, draft: 0, approved: 0, grossPaise: 0, netPaise: 0, paidPaise: 0, pendingPaise: 0, deductionsPaise: 0, notGenerated: 0 };
}

/** The signed-in employee's approved payslips (self-service). */
export async function ownPayslips(user: SessionUser): Promise<{ linked: boolean; rows: PayslipRow[] }> {
  await connectToDatabase();
  const own = await getOwnEmployee(user);
  if (!own) return { linked: false, rows: [] };
  const docs = (await PayslipModel.find({ employee: new Types.ObjectId(own.id), status: "approved" }).sort({ month: -1 }).lean()) as PayslipDoc[];
  return { linked: true, rows: docs.map(toRow) };
}

/** Payslip detail. Without payroll:read only the user's own approved payslips are visible. */
export async function getPayslip(user: SessionUser, id: string): Promise<PayslipDetail | null> {
  await connectToDatabase();
  if (!Types.ObjectId.isValid(id)) return null;
  const doc = (await PayslipModel.findById(id).lean()) as PayslipDoc | null;
  if (!doc) return null;
  if (!hasPermission(user, "payroll:read")) {
    const own = await getOwnEmployee(user);
    if (!own || own.id !== doc.employee.toString() || doc.status !== "approved") return null;
  }
  const accountIds = doc.payments.map((p) => p.account);
  const advanceIds = doc.advanceRecoveries.map((r) => r.advance);
  const [users, accounts, advances] = await Promise.all([
    userNames([doc.approvedBy, ...doc.payments.map((p) => p.createdBy)]),
    accountIds.length ? FinancialAccountModel.find({ _id: { $in: accountIds } }).select("name").lean() : Promise.resolve([]),
    advanceIds.length ? SalaryAdvanceModel.find({ _id: { $in: advanceIds } }).select("advanceNumber").lean() : Promise.resolve([]),
  ]);
  const accountName = new Map(accounts.map((a) => [a._id.toString(), a.name]));
  const advanceNumber = new Map(advances.map((a) => [a._id.toString(), a.advanceNumber]));
  const att = doc.attendance;
  return {
    ...toRow(doc),
    employee: {
      joiningDate: isoOrNull(doc.employeeSnapshot?.joiningDate),
      pan: doc.employeeSnapshot?.pan ?? "",
      bankName: doc.employeeSnapshot?.bankName ?? "",
      accountNumberMasked: maskAccountNumber(doc.employeeSnapshot?.accountNumber),
      ifsc: doc.employeeSnapshot?.ifsc ?? "",
    },
    attendance: {
      calendarDays: att?.calendarDays ?? 0,
      workingDays: att?.workingDays ?? 0,
      payableDays: att?.payableDays ?? 0,
      presentDays: att?.presentDays ?? 0,
      halfDays: att?.halfDays ?? 0,
      absentDays: att?.absentDays ?? 0,
      paidLeaveDays: att?.paidLeaveDays ?? 0,
      unpaidLeaveDays: att?.unpaidLeaveDays ?? 0,
      holidays: att?.holidays ?? 0,
      weeklyOffs: att?.weeklyOffs ?? 0,
      notEmployedDays: att?.notEmployedDays ?? 0,
      lateDays: att?.lateDays ?? 0,
      overtimeMinutes: att?.overtimeMinutes ?? 0,
    },
    basicPaise: doc.basicPaise ?? 0,
    allowances: components(doc.allowances),
    allowancesPaise: doc.allowancesPaise ?? 0,
    incentivesPaise: doc.incentivesPaise ?? 0,
    bonusPaise: doc.bonusPaise ?? 0,
    overtimePaise: doc.overtimePaise ?? 0,
    attendanceDeductionPaise: doc.attendanceDeductionPaise ?? 0,
    leaveDeductionPaise: doc.leaveDeductionPaise ?? 0,
    otherDeductions: components(doc.otherDeductions),
    otherDeductionsPaise: doc.otherDeductionsPaise ?? 0,
    extraDeductions: components(doc.extraDeductions),
    advanceRecoveryPaise: doc.advanceRecoveryPaise ?? 0,
    advanceRecoveries: doc.advanceRecoveries.map((r) => ({
      advanceId: r.advance.toString(),
      advanceNumber: advanceNumber.get(r.advance.toString()) ?? "",
      amountPaise: r.amountPaise,
    })),
    payments: doc.payments
      .map((p) => ({
        id: (p as { _id?: Types.ObjectId })._id?.toString() ?? "",
        paidAt: p.paidAt.toISOString(),
        amountPaise: p.amountPaise,
        method: p.method as PaymentMethod,
        methodLabel: PAYMENT_METHOD_LABELS[p.method as PaymentMethod],
        accountName: accountName.get(p.account.toString()) ?? "",
        reference: p.reference ?? "",
        notes: p.notes ?? "",
        createdByName: users.get(p.createdBy.toString()) ?? null,
      }))
      .sort((a, b) => a.paidAt.localeCompare(b.paidAt)),
    notes: doc.notes ?? "",
    approvedByName: doc.approvedBy ? (users.get(doc.approvedBy.toString()) ?? null) : null,
    approvedAt: isoOrNull(doc.approvedAt),
    cancelledAt: isoOrNull(doc.cancelledAt),
    cancelReason: doc.cancelReason ?? "",
    createdAt: doc.createdAt.toISOString(),
  };
}

// ── Generation & drafts ──────────────────────────────────────────────────

export type GenerationResult = {
  month: string;
  created: number;
  existing: number;
  skipped: { employeeId: string; name: string; reason: string }[];
  warnings: { employeeId: string; name: string; warning: string }[];
};

/**
 * Creates draft payslips for everyone on the payroll in `month` who does not
 * have one yet. Safe to run again: existing payslips are skipped, and the
 * unique index makes a second concurrent run unable to create duplicates.
 */
export async function generatePayroll(user: SessionUser, month: string): Promise<GenerationResult> {
  await connectToDatabase();
  assertMonthNotFuture(month);
  const hr = (await getAccountsSettings()).hr;
  const employees = (await EmployeeModel.find(workingInMonthFilter(month)).sort({ fullName: 1 }).lean()) as EmployeeDoc[];
  const existing = new Set(
    (await PayslipModel.find({ month, uniqueKey: { $type: "string" } }).select("employee").lean()).map((p) => p.employee.toString()),
  );
  const result: GenerationResult = { month, created: 0, existing: 0, skipped: [], warnings: [] };

  for (const employee of employees) {
    const employeeId = employee._id.toString();
    if (existing.has(employeeId)) {
      result.existing++;
      continue;
    }
    const structure = (await structureFor(employee._id, month)) as SalaryStructureDoc | null;
    if (!structure) {
      result.skipped.push({ employeeId, name: employee.fullName, reason: "No salary structure effective in this month" });
      continue;
    }
    try {
      await withTransaction(async (session) => {
        const { fields, warnings } = await computePayslipFields(
          { employee, structure, month, hr, incentivesPaise: 0, bonusPaise: 0, extraDeductions: [] },
          session,
        );
        const [payslip] = await PayslipModel.create(
          [
            {
              ...fields,
              payslipNumber: await nextSimpleNumber("payslip", session),
              employee: employee._id,
              month,
              uniqueKey: `${employeeId}:${month}`,
              status: "draft",
              paymentStatus: "pending",
              createdBy: user.id,
            },
          ],
          { session },
        );
        for (const warning of warnings) result.warnings.push({ employeeId, name: employee.fullName, warning });
        await logActivity(
          {
            actor: user,
            action: "payroll.generated",
            entityType: "payroll",
            entityId: payslip._id,
            entityLabel: payslip.payslipNumber,
            message: `Generated ${formatMonthKey(month)} payslip for ${employee.fullName}: net ${formatINR(fields.netPaise)}`,
            sensitive: true,
          },
          session,
        );
      });
      result.created++;
    } catch (error) {
      if (isDuplicateKeyError(error)) result.existing++;
      else throw error;
    }
  }
  return result;
}

async function loadDraft(id: string, session?: ClientSession) {
  const payslip = await PayslipModel.findById(toObjectId(id, "Payslip")).session(session ?? null);
  if (!payslip) throw new NotFoundError("Payslip");
  if (payslip.status !== "draft") throw new ConflictError("Only draft payslips can be changed.");
  return payslip;
}

async function recompute(
  payslip: InstanceType<typeof PayslipModel>,
  inputs: { incentivesPaise: number; bonusPaise: number; extraDeductions: SalaryComponent[] },
  session: ClientSession,
) {
  const employee = (await EmployeeModel.findById(payslip.employee).session(session).lean()) as EmployeeDoc | null;
  if (!employee) throw new NotFoundError("Employee");
  const structure = (await structureFor(employee._id, payslip.month, session)) as SalaryStructureDoc | null;
  if (!structure) throw new ConflictError("This employee has no salary structure effective in this month.");
  const hr = (await getAccountsSettings(session)).hr;
  const { fields, warnings } = await computePayslipFields(
    { employee, structure, month: payslip.month, hr, ...inputs },
    session,
  );
  payslip.set(fields);
  return warnings;
}

export async function updatePayslipAdjustments(user: SessionUser, id: string, data: PayslipAdjustData) {
  await connectToDatabase();
  return withTransaction(async (session) => {
    const payslip = await loadDraft(id, session);
    const warnings = await recompute(
      payslip,
      {
        incentivesPaise: data.incentives,
        bonusPaise: data.bonus,
        extraDeductions: data.extraDeductions.map((d) => ({ name: d.name, amountPaise: d.amount })),
      },
      session,
    );
    payslip.notes = data.notes;
    await payslip.save({ session });
    await logActivity(
      {
        actor: user,
        action: "payroll.adjusted",
        entityType: "payroll",
        entityId: payslip._id,
        entityLabel: payslip.payslipNumber,
        message: `Adjusted payslip: incentives ${formatINR(data.incentives)}, bonus ${formatINR(data.bonus)}, ${data.extraDeductions.length} one-off deduction(s); net ${formatINR(payslip.netPaise ?? 0)}`,
        sensitive: true,
      },
      session,
    );
    return { id: payslip._id.toString(), netPaise: payslip.netPaise ?? 0, warnings };
  });
}

/** Re-reads attendance, salary structure and advances for a draft, keeping its adjustments. */
export async function recalculatePayslip(user: SessionUser, id: string) {
  await connectToDatabase();
  return withTransaction(async (session) => {
    const payslip = await loadDraft(id, session);
    const warnings = await recompute(
      payslip,
      {
        incentivesPaise: payslip.incentivesPaise ?? 0,
        bonusPaise: payslip.bonusPaise ?? 0,
        extraDeductions: components(payslip.extraDeductions),
      },
      session,
    );
    await payslip.save({ session });
    await logActivity(
      {
        actor: user,
        action: "payroll.recalculated",
        entityType: "payroll",
        entityId: payslip._id,
        entityLabel: payslip.payslipNumber,
        message: `Recalculated payslip from current attendance and salary: net ${formatINR(payslip.netPaise ?? 0)}`,
        sensitive: true,
      },
      session,
    );
    return { id: payslip._id.toString(), netPaise: payslip.netPaise ?? 0, warnings };
  });
}

export async function deleteDraftPayslip(user: SessionUser, id: string) {
  await connectToDatabase();
  const payslip = await PayslipModel.findOneAndDelete({ _id: toObjectId(id, "Payslip"), status: "draft" });
  if (!payslip) throw new ConflictError("Only draft payslips can be deleted. Cancel an approved payslip instead.");
  await logActivity({
    actor: user,
    action: "payroll.draft_deleted",
    entityType: "payroll",
    entityId: payslip._id,
    entityLabel: payslip.payslipNumber,
    message: `Deleted draft ${formatMonthKey(payslip.month)} payslip for ${payslip.employeeSnapshot?.fullName ?? "employee"}`,
    sensitive: true,
  });
  return { ok: true };
}

// ── Approval & cancellation ──────────────────────────────────────────────

/** Approves inside the caller's transaction: ledger entry + advance recoveries. */
async function approveInSession(user: SessionUser, id: Types.ObjectId, session: ClientSession) {
  const payslip = await PayslipModel.findById(id).session(session);
  if (!payslip) throw new NotFoundError("Payslip");
  if (payslip.status !== "draft") throw new ConflictError("This payslip is not a draft.");
  const gross = payslip.grossEarningsPaise ?? 0;
  const net = payslip.netPaise ?? 0;
  const advance = payslip.advanceRecoveryPaise ?? 0;
  const other = payslip.otherDeductionsPaise ?? 0;
  if (gross !== net + advance + other) throw new ConflictError("Payslip totals do not add up. Recalculate it before approving.");

  const { end } = monthBounds(payslip.month);
  const now = new Date();
  const date = end.getTime() < now.getTime() ? end : now;
  const name = payslip.employeeSnapshot?.fullName ?? "employee";

  await applyPayrollRecoveries(
    session,
    payslip.advanceRecoveries.map((r) => ({ advance: r.advance, amountPaise: r.amountPaise })),
    { id: payslip._id, month: payslip.month, date },
    user,
  );
  if (gross > 0) {
    const a = await systemAccountIds(
      { expense: "salary_expense", payable: "salary_payable", advances: "employee_advances", deductions: "payroll_deductions_payable" },
      session,
    );
    await postJournal(session, {
      date,
      narration: `Salary for ${formatMonthKey(payslip.month)} — ${name}`,
      source: { type: "payslip", id: payslip._id, event: "approved", label: payslip.payslipNumber },
      lines: [
        { account: a.expense, debitPaise: gross, memo: name },
        { account: a.payable, creditPaise: net, memo: name },
        { account: a.advances, creditPaise: advance, memo: name },
        { account: a.deductions, creditPaise: other, memo: name },
      ],
      user,
    });
  }
  payslip.status = "approved";
  payslip.approvedBy = new Types.ObjectId(user.id);
  payslip.approvedAt = now;
  payslip.paymentStatus = net === 0 ? "paid" : "pending";
  await payslip.save({ session });
  await logActivity(
    {
      actor: user,
      action: "payroll.approved",
      entityType: "payroll",
      entityId: payslip._id,
      entityLabel: payslip.payslipNumber,
      message: `Approved ${formatMonthKey(payslip.month)} salary for ${name}: gross ${formatINR(gross)}, net ${formatINR(net)}`,
      sensitive: true,
    },
    session,
  );
  return payslip;
}

export async function approvePayslip(user: SessionUser, id: string) {
  await connectToDatabase();
  const payslipId = toObjectId(id, "Payslip");
  const payslip = await withTransaction((session) => approveInSession(user, payslipId, session));
  return { id: payslip._id.toString(), status: payslip.status };
}

/** Approves every draft of the month, each in its own transaction. */
export async function approvePayrollMonth(user: SessionUser, month: string) {
  await connectToDatabase();
  const drafts = await PayslipModel.find({ month, status: "draft" }).select("_id employeeSnapshot.fullName").lean();
  const result = { approved: 0, failed: [] as { name: string; error: string }[] };
  for (const draft of drafts) {
    try {
      await withTransaction((session) => approveInSession(user, draft._id, session));
      result.approved++;
    } catch (error) {
      result.failed.push({ name: draft.employeeSnapshot?.fullName ?? "", error: error instanceof Error ? error.message : "Failed" });
    }
  }
  return result;
}

/**
 * Cancels an approved payslip that has no payments: reverses its ledger
 * entry, gives back the advance recoveries and frees the month so it can be
 * generated again.
 */
export async function cancelPayslip(user: SessionUser, id: string, reason: string) {
  await connectToDatabase();
  return withTransaction(async (session) => {
    const payslip = await PayslipModel.findById(toObjectId(id, "Payslip")).session(session);
    if (!payslip) throw new NotFoundError("Payslip");
    if (payslip.status === "draft") throw new ConflictError("Delete the draft instead.");
    if (payslip.status === "cancelled") throw new ConflictError("This payslip is already cancelled.");
    if ((payslip.paidPaise ?? 0) > 0 || payslip.payments.length > 0) {
      throw new ConflictError("This payslip has salary payments recorded and cannot be cancelled.");
    }
    await reverseJournal(session, {
      source: { type: "payslip", id: payslip._id, event: "approved" },
      date: new Date(),
      narration: `Payslip ${payslip.payslipNumber} cancelled: ${reason}`,
      user,
    });
    await revertPayrollRecoveries(session, payslip._id);
    payslip.status = "cancelled";
    payslip.cancelledAt = new Date();
    payslip.cancelReason = reason;
    payslip.uniqueKey = undefined;
    await payslip.save({ session });
    await logActivity(
      {
        actor: user,
        action: "payroll.cancelled",
        entityType: "payroll",
        entityId: payslip._id,
        entityLabel: payslip.payslipNumber,
        message: `Cancelled ${formatMonthKey(payslip.month)} payslip for ${payslip.employeeSnapshot?.fullName ?? "employee"}: ${reason}`,
        sensitive: true,
      },
      session,
    );
    return { id: payslip._id.toString() };
  });
}

// ── Payments ─────────────────────────────────────────────────────────────

function assertNotFuture(date: Date) {
  if (date.getTime() >= addDays(startOfDayIST(new Date()), 1).getTime()) {
    throw new BadRequestError("Payment date cannot be in the future.", { paidAt: ["Payment date cannot be in the future"] });
  }
}

async function payInSession(
  user: SessionUser,
  id: Types.ObjectId,
  data: { paidAt: Date; amount: number | "due"; method: PaymentMethod; account: string | null; reference: string; notes: string },
  session: ClientSession,
) {
  const payslip = await PayslipModel.findById(id).session(session);
  if (!payslip) throw new NotFoundError("Payslip");
  if (payslip.status !== "approved") throw new ConflictError("Approve the payslip before paying it.");
  const due = (payslip.netPaise ?? 0) - (payslip.paidPaise ?? 0);
  if (due <= 0) throw new ConflictError("This salary is already fully paid.");
  const amount = data.amount === "due" ? due : data.amount;
  if (amount > due) throw new BadRequestError(`Only ${formatINR(due)} is still due.`, { amount: [`Maximum ${formatINR(due)}`] });
  const money = await resolveMoneyAccount(session, data.account, data.method);
  await assertSufficientBalance(session, money, amount);

  const paymentId = new Types.ObjectId();
  payslip.payments.push({
    _id: paymentId,
    paidAt: data.paidAt,
    amountPaise: amount,
    method: data.method,
    account: money.financialAccountId,
    reference: data.reference,
    notes: data.notes,
    createdBy: new Types.ObjectId(user.id),
    createdAt: new Date(),
  });
  payslip.paidPaise = (payslip.paidPaise ?? 0) + amount;
  payslip.paymentStatus = payslip.paidPaise >= (payslip.netPaise ?? 0) ? "paid" : "partially_paid";
  await payslip.save({ session });

  const name = payslip.employeeSnapshot?.fullName ?? "employee";
  const { payable } = await systemAccountIds({ payable: "salary_payable" }, session);
  await postJournal(session, {
    date: data.paidAt,
    narration: `Salary paid for ${formatMonthKey(payslip.month)} — ${name}`,
    source: { type: "payslip", id: payslip._id, event: `payment:${paymentId}`, label: payslip.payslipNumber },
    lines: [
      { account: payable, debitPaise: amount, memo: name },
      { account: money.ledgerAccountId, creditPaise: amount, memo: name },
    ],
    user,
  });
  await logActivity(
    {
      actor: user,
      action: "payroll.paid",
      entityType: "payroll",
      entityId: payslip._id,
      entityLabel: payslip.payslipNumber,
      message: `Paid ${formatINR(amount)} salary to ${name} by ${PAYMENT_METHOD_LABELS[data.method]} from ${money.name}`,
      sensitive: true,
    },
    session,
  );
  return { payslip, amount };
}

export async function recordSalaryPayment(user: SessionUser, id: string, data: SalaryPaymentData) {
  await connectToDatabase();
  assertNotFuture(data.paidAt);
  const payslipId = toObjectId(id, "Payslip");
  const { payslip } = await withTransaction((session) => payInSession(user, payslipId, data, session));
  return { id: payslip._id.toString(), paymentStatus: payslip.paymentStatus, paidPaise: payslip.paidPaise ?? 0 };
}

/** Pays what is still due on every approved payslip of the month. */
export async function payPayrollMonth(user: SessionUser, data: PayMonthData) {
  await connectToDatabase();
  assertNotFuture(data.paidAt);
  const approved = await PayslipModel.find({ month: data.month, status: "approved", paymentStatus: { $ne: "paid" } })
    .select("_id employeeSnapshot.fullName")
    .lean();
  const result = { paid: 0, totalPaise: 0, failed: [] as { name: string; error: string }[] };
  for (const p of approved) {
    try {
      const { amount } = await withTransaction((session) =>
        payInSession(user, p._id, { ...data, amount: "due", notes: "" }, session),
      );
      result.paid++;
      result.totalPaise += amount;
    } catch (error) {
      result.failed.push({ name: p.employeeSnapshot?.fullName ?? "", error: error instanceof Error ? error.message : "Failed" });
    }
  }
  return result;
}

// ── Report ───────────────────────────────────────────────────────────────

/** Every live payslip of a month with its full breakdown, for the payroll report export. */
export async function payrollReportRows(month: string) {
  await connectToDatabase();
  const docs = (await PayslipModel.find({ month, status: { $ne: "cancelled" } })
    .sort({ "employeeSnapshot.fullName": 1 })
    .lean()) as PayslipDoc[];
  return docs.map((d) => ({
    ...toRow(d),
    basicPaise: d.basicPaise ?? 0,
    allowancesPaise: d.allowancesPaise ?? 0,
    incentivesPaise: d.incentivesPaise ?? 0,
    bonusPaise: d.bonusPaise ?? 0,
    overtimePaise: d.overtimePaise ?? 0,
    attendanceDeductionPaise: d.attendanceDeductionPaise ?? 0,
    leaveDeductionPaise: d.leaveDeductionPaise ?? 0,
    otherDeductionsPaise: d.otherDeductionsPaise ?? 0,
    advanceRecoveryPaise: d.advanceRecoveryPaise ?? 0,
  }));
}
