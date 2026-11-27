import "server-only";
import { Types, type ClientSession } from "mongoose";
import { addDays } from "date-fns";
import { PAYMENT_METHOD_LABELS, type AdvanceStatus, type PaymentMethod } from "@/lib/constants";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { escapeRegex, paginated, skipFor } from "@/lib/list-params";
import { connectToDatabase, withTransaction } from "@/lib/mongodb";
import { hasAnyPermission, hasPermission } from "@/lib/permissions";
import { startOfDayIST } from "@/lib/utils/date";
import { formatINR } from "@/lib/utils/money";
import type {
  AdvanceDisburseData,
  AdvanceRepaymentData,
  AdvanceRequestData,
  AdvanceReviewData,
} from "@/lib/validations/advance";
import { EmployeeModel } from "@/models/employee";
import { FinancialAccountModel } from "@/models/financial-account";
import { SalaryAdvanceModel, type SalaryAdvanceDoc } from "@/models/salary-advance";
import type { ListParams, Option, Paginated, SessionUser } from "@/types";
import { postJournal, systemAccountId } from "../accounts/ledger.service";
import { assertSufficientBalance, resolveMoneyAccount } from "../accounts/money-accounts";
import { logActivity } from "../activity.service";
import { isoOrNull, userNames } from "../lookup.service";
import { nextSimpleNumber } from "../numbering.service";
import { andFilters, toObjectId } from "../scope";
import { getOwnEmployee } from "./employee-access";

/**
 * Salary advances: request → approve/reject → disburse (Dr Employee
 * Advances, Cr Bank/Cash) → recovered by payroll deductions or direct
 * repayment (Dr Bank/Cash, Cr Employee Advances) → settled at zero.
 */

export const ADVANCE_SORTS = ["createdAt", "requestedPaise", "advanceNumber"] as const;
export type AdvanceSort = (typeof ADVANCE_SORTS)[number];

/** Users who see every employee's advances. */
export function canSeeAllAdvances(user: SessionUser) {
  return hasAnyPermission(user, ["payroll:read", "advances:approve", "payroll:pay"]);
}

export type AdvanceRow = {
  id: string;
  advanceNumber: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  requestedPaise: number;
  approvedPaise: number;
  recoveredPaise: number;
  outstandingPaise: number;
  monthlyDeductionPaise: number;
  recoveryStartMonth: string | null;
  status: AdvanceStatus;
  reason: string;
  createdAt: string;
  disbursedAt: string | null;
};

export type AdvanceRecoveryEntry = {
  id: string;
  date: string;
  amountPaise: number;
  kind: "payroll" | "direct";
  payslipId: string | null;
  month: string | null;
  accountName: string | null;
  methodLabel: string | null;
  reference: string;
  createdByName: string | null;
};

export type AdvanceDetail = AdvanceRow & {
  reviewNote: string;
  reviewedByName: string | null;
  reviewedAt: string | null;
  settledAt: string | null;
  disbursement: { accountName: string | null; methodLabel: string | null; reference: string } | null;
  recoveries: AdvanceRecoveryEntry[];
  createdByName: string | null;
};

/** Outstanding = paid out − recovered (0 until disbursed). */
export function advanceOutstanding(doc: Pick<SalaryAdvanceDoc, "status" | "approvedPaise" | "recoveredPaise">) {
  if (doc.status !== "disbursed" && doc.status !== "settled") return 0;
  return Math.max(0, (doc.approvedPaise ?? 0) - (doc.recoveredPaise ?? 0));
}

async function employeeNames(ids: Types.ObjectId[]) {
  const unique = [...new Set(ids.map(String))];
  const docs = unique.length ? await EmployeeModel.find({ _id: { $in: unique } }).select("fullName employeeCode").lean() : [];
  return new Map(docs.map((d) => [d._id.toString(), { name: d.fullName, code: d.employeeCode }]));
}

function toRow(d: SalaryAdvanceDoc, employees: Map<string, { name: string; code: string }>): AdvanceRow {
  const e = employees.get(d.employee.toString());
  return {
    id: d._id.toString(),
    advanceNumber: d.advanceNumber,
    employeeId: d.employee.toString(),
    employeeName: e?.name ?? "",
    employeeCode: e?.code ?? "",
    requestedPaise: d.requestedPaise,
    approvedPaise: d.approvedPaise ?? 0,
    recoveredPaise: d.recoveredPaise ?? 0,
    outstandingPaise: advanceOutstanding(d),
    monthlyDeductionPaise: d.monthlyDeductionPaise ?? 0,
    recoveryStartMonth: d.recoveryStartMonth ?? null,
    status: d.status as AdvanceStatus,
    reason: d.reason,
    createdAt: d.createdAt.toISOString(),
    disbursedAt: isoOrNull(d.disbursedAt),
  };
}

/** Visibility filter: everyone's advances, or only the user's own employee record. */
async function scopeFilter(user: SessionUser): Promise<Record<string, unknown>> {
  if (canSeeAllAdvances(user)) return {};
  const own = await getOwnEmployee(user);
  return { employee: own ? new Types.ObjectId(own.id) : new Types.ObjectId() };
}

export async function listAdvances(
  user: SessionUser,
  params: ListParams<AdvanceSort>,
  filters: { status?: AdvanceStatus; employee?: string } = {},
): Promise<Paginated<AdvanceRow>> {
  await connectToDatabase();
  const base: Record<string, unknown> = {};
  if (filters.status) base.status = filters.status;
  if (filters.employee && Types.ObjectId.isValid(filters.employee)) base.employee = new Types.ObjectId(filters.employee);
  let search: Record<string, unknown> = {};
  if (params.q) {
    const re = new RegExp(escapeRegex(params.q), "i");
    const employees = await EmployeeModel.find({ $or: [{ fullName: re }, { employeeCode: re }] }).select("_id").limit(200).lean();
    search = { $or: [{ advanceNumber: re }, { reason: re }, { employee: { $in: employees.map((e) => e._id) } }] };
  }
  const query = andFilters(base, search, await scopeFilter(user));
  const sort: Record<string, 1 | -1> = { [params.sort]: params.dir === "asc" ? 1 : -1, _id: -1 };
  const [docs, total] = await Promise.all([
    SalaryAdvanceModel.find(query).sort(sort).skip(skipFor(params)).limit(params.pageSize).lean(),
    SalaryAdvanceModel.countDocuments(query),
  ]);
  const names = await employeeNames(docs.map((d) => d.employee));
  return paginated(
    (docs as SalaryAdvanceDoc[]).map((d) => toRow(d, names)),
    total,
    params,
  );
}

export async function advanceSummary(user: SessionUser) {
  await connectToDatabase();
  const scope = await scopeFilter(user);
  const docs = await SalaryAdvanceModel.find(andFilters(scope, { status: { $in: ["requested", "approved", "disbursed"] } }))
    .select("status approvedPaise recoveredPaise requestedPaise")
    .lean();
  let outstandingPaise = 0;
  let pendingRequests = 0;
  let awaitingPayment = 0;
  let recovering = 0;
  for (const d of docs) {
    if (d.status === "requested") pendingRequests++;
    if (d.status === "approved") awaitingPayment++;
    if (d.status === "disbursed") {
      recovering++;
      outstandingPaise += advanceOutstanding(d);
    }
  }
  return { outstandingPaise, pendingRequests, awaitingPayment, recovering };
}

export async function getAdvance(user: SessionUser, id: string): Promise<AdvanceDetail | null> {
  await connectToDatabase();
  if (!Types.ObjectId.isValid(id)) return null;
  const doc = (await SalaryAdvanceModel.findOne(andFilters({ _id: new Types.ObjectId(id) }, await scopeFilter(user))).lean()) as
    | SalaryAdvanceDoc
    | null;
  if (!doc) return null;
  const accountIds = [doc.disbursement?.account, ...doc.recoveries.map((r) => r.account)].filter(Boolean) as Types.ObjectId[];
  const [names, users, accounts] = await Promise.all([
    employeeNames([doc.employee]),
    userNames([doc.createdBy, doc.reviewedBy, ...doc.recoveries.map((r) => r.createdBy)]),
    accountIds.length ? FinancialAccountModel.find({ _id: { $in: accountIds } }).select("name").lean() : Promise.resolve([]),
  ]);
  const accountName = new Map(accounts.map((a) => [a._id.toString(), a.name]));
  return {
    ...toRow(doc, names),
    reviewNote: doc.reviewNote ?? "",
    reviewedByName: doc.reviewedBy ? (users.get(doc.reviewedBy.toString()) ?? null) : null,
    reviewedAt: isoOrNull(doc.reviewedAt),
    settledAt: isoOrNull(doc.settledAt),
    disbursement: doc.disbursement?.method
      ? {
          accountName: doc.disbursement.account ? (accountName.get(doc.disbursement.account.toString()) ?? null) : null,
          methodLabel: PAYMENT_METHOD_LABELS[doc.disbursement.method as PaymentMethod] ?? null,
          reference: doc.disbursement.reference ?? "",
        }
      : null,
    recoveries: [...doc.recoveries]
      .sort((a, b) => a.date.getTime() - b.date.getTime())
      .map((r) => ({
        id: (r as { _id?: Types.ObjectId })._id?.toString() ?? `${r.date.getTime()}`,
        date: r.date.toISOString(),
        amountPaise: r.amountPaise,
        kind: r.kind as "payroll" | "direct",
        payslipId: r.payslip?.toString() ?? null,
        month: r.month ?? null,
        accountName: r.account ? (accountName.get(r.account.toString()) ?? null) : null,
        methodLabel: r.method ? (PAYMENT_METHOD_LABELS[r.method as PaymentMethod] ?? null) : null,
        reference: r.reference ?? "",
        createdByName: users.get(r.createdBy.toString()) ?? null,
      })),
    createdByName: users.get(doc.createdBy.toString()) ?? null,
  };
}

function assertNotFuture(date: Date, field: string) {
  if (date.getTime() >= addDays(startOfDayIST(new Date()), 1).getTime()) {
    throw new BadRequestError("The date cannot be in the future.", { [field]: ["Date cannot be in the future"] });
  }
}

export async function requestAdvance(user: SessionUser, data: AdvanceRequestData) {
  await connectToDatabase();
  let employeeId: string;
  const own = await getOwnEmployee(user);
  if (data.employee && data.employee !== own?.id) {
    if (!hasAnyPermission(user, ["advances:approve", "payroll:manage"])) throw new ForbiddenError("You can only request an advance for yourself.");
    employeeId = data.employee;
  } else {
    if (!own) throw new ForbiddenError("Your login is not linked to an employee record. Ask HR to link it.");
    employeeId = own.id;
  }
  const employee = await EmployeeModel.findById(employeeId).select("fullName isActive").lean();
  if (!employee) throw new BadRequestError("Choose an employee.", { employee: ["Choose an employee"] });
  if (!employee.isActive) throw new ConflictError("Advances cannot be requested for an inactive employee.");

  const advance = await SalaryAdvanceModel.create({
    advanceNumber: await nextSimpleNumber("advance"),
    employee: employee._id,
    requestedPaise: data.amount,
    reason: data.reason,
    monthlyDeductionPaise: data.monthlyDeduction,
    recoveryStartMonth: data.recoveryStartMonth ?? undefined,
    status: "requested",
    createdBy: user.id,
  });
  await logActivity({
    actor: user,
    action: "advance.requested",
    entityType: "salary_advance",
    entityId: advance._id,
    entityLabel: advance.advanceNumber,
    message: `Requested salary advance ${advance.advanceNumber} of ${formatINR(data.amount)} for ${employee.fullName}`,
    sensitive: true,
  });
  return { id: advance._id.toString(), advanceNumber: advance.advanceNumber };
}

export async function reviewAdvance(user: SessionUser, id: string, data: AdvanceReviewData) {
  await connectToDatabase();
  const advance = await SalaryAdvanceModel.findById(toObjectId(id, "Salary advance"));
  if (!advance) throw new NotFoundError("Salary advance");
  if (advance.status !== "requested") throw new ConflictError("Only requested advances can be approved or rejected.");
  advance.reviewedBy = new Types.ObjectId(user.id);
  advance.reviewedAt = new Date();
  advance.reviewNote = data.note;
  if (data.decision === "approve") {
    advance.status = "approved";
    advance.approvedPaise = data.approvedAmount;
    advance.monthlyDeductionPaise = data.monthlyDeduction;
    advance.recoveryStartMonth = data.recoveryStartMonth ?? undefined;
  } else {
    advance.status = "rejected";
  }
  await advance.save();
  await logActivity({
    actor: user,
    action: data.decision === "approve" ? "advance.approved" : "advance.rejected",
    entityType: "salary_advance",
    entityId: advance._id,
    entityLabel: advance.advanceNumber,
    message:
      data.decision === "approve"
        ? `Approved advance ${advance.advanceNumber} for ${formatINR(data.approvedAmount)}, recovering ${formatINR(data.monthlyDeduction)} a month from ${data.recoveryStartMonth}`
        : `Rejected advance ${advance.advanceNumber}: ${data.note}`,
    sensitive: true,
  });
  return { id: advance._id.toString(), status: advance.status };
}

export async function cancelAdvance(user: SessionUser, id: string) {
  await connectToDatabase();
  const advance = await SalaryAdvanceModel.findById(toObjectId(id, "Salary advance"));
  if (!advance) throw new NotFoundError("Salary advance");
  const own = await getOwnEmployee(user);
  const isOwn = own?.id === advance.employee.toString();
  const isApprover = hasPermission(user, "advances:approve");
  if (!isOwn && !isApprover) throw new NotFoundError("Salary advance");
  if (advance.status !== "requested" && !(isApprover && advance.status === "approved")) {
    throw new ConflictError("Only advances that have not been paid out can be cancelled.");
  }
  advance.status = "cancelled";
  await advance.save();
  await logActivity({
    actor: user,
    action: "advance.cancelled",
    entityType: "salary_advance",
    entityId: advance._id,
    entityLabel: advance.advanceNumber,
    message: `Cancelled advance ${advance.advanceNumber}`,
    sensitive: true,
  });
  return { id: advance._id.toString() };
}

/** Pays an approved advance out of a bank/cash account. */
export async function disburseAdvance(user: SessionUser, id: string, data: AdvanceDisburseData) {
  await connectToDatabase();
  assertNotFuture(data.paidAt, "paidAt");
  return withTransaction(async (session) => {
    const advance = await SalaryAdvanceModel.findById(toObjectId(id, "Salary advance")).session(session);
    if (!advance) throw new NotFoundError("Salary advance");
    if (advance.status !== "approved") throw new ConflictError("Only approved advances can be paid out.");
    const amount = advance.approvedPaise ?? 0;
    if (amount <= 0) throw new ConflictError("This advance has no approved amount.");
    const employee = await EmployeeModel.findById(advance.employee).select("fullName").session(session).lean();
    const money = await resolveMoneyAccount(session, data.account, data.method);
    await assertSufficientBalance(session, money, amount);
    const advancesAccount = await systemAccountId("employee_advances", session);
    await postJournal(session, {
      date: data.paidAt,
      narration: `Salary advance ${advance.advanceNumber} paid to ${employee?.fullName ?? "employee"}`,
      source: { type: "salary_advance", id: advance._id, event: "disbursed", label: advance.advanceNumber },
      lines: [
        { account: advancesAccount, debitPaise: amount, memo: employee?.fullName },
        { account: money.ledgerAccountId, creditPaise: amount },
      ],
      user,
    });
    advance.status = "disbursed";
    advance.disbursedAt = data.paidAt;
    advance.disbursement = { account: money.financialAccountId, method: data.method, reference: data.reference };
    await advance.save({ session });
    await logActivity(
      {
        actor: user,
        action: "advance.disbursed",
        entityType: "salary_advance",
        entityId: advance._id,
        entityLabel: advance.advanceNumber,
        message: `Paid advance ${advance.advanceNumber} of ${formatINR(amount)} from ${money.name}`,
        sensitive: true,
      },
      session,
    );
    return { id: advance._id.toString() };
  });
}

/** Employee pays back (part of) an advance directly instead of through payroll. */
export async function repayAdvance(user: SessionUser, id: string, data: AdvanceRepaymentData) {
  await connectToDatabase();
  assertNotFuture(data.paidAt, "paidAt");
  return withTransaction(async (session) => {
    const advance = await SalaryAdvanceModel.findById(toObjectId(id, "Salary advance")).session(session);
    if (!advance) throw new NotFoundError("Salary advance");
    if (advance.status !== "disbursed") throw new ConflictError("Only advances being recovered can be repaid.");
    const outstanding = advanceOutstanding(advance);
    if (data.amount > outstanding) {
      throw new BadRequestError(`The outstanding balance is ${formatINR(outstanding)}.`, { amount: [`Maximum ${formatINR(outstanding)}`] });
    }
    const money = await resolveMoneyAccount(session, data.account, data.method);
    const recoveryId = new Types.ObjectId();
    advance.recoveries.push({
      _id: recoveryId,
      date: data.paidAt,
      amountPaise: data.amount,
      kind: "direct",
      account: money.financialAccountId,
      method: data.method,
      reference: data.reference,
      createdBy: new Types.ObjectId(user.id),
    });
    advance.recoveredPaise = (advance.recoveredPaise ?? 0) + data.amount;
    if (advanceOutstanding(advance) === 0) {
      advance.status = "settled";
      advance.settledAt = new Date();
    }
    await advance.save({ session });
    await postJournal(session, {
      date: data.paidAt,
      narration: `Repayment of salary advance ${advance.advanceNumber}`,
      source: { type: "salary_advance", id: advance._id, event: `repayment:${recoveryId}`, label: advance.advanceNumber },
      lines: [
        { account: money.ledgerAccountId, debitPaise: data.amount },
        { account: await systemAccountId("employee_advances", session), creditPaise: data.amount },
      ],
      user,
    });
    await logActivity(
      {
        actor: user,
        action: "advance.repaid",
        entityType: "salary_advance",
        entityId: advance._id,
        entityLabel: advance.advanceNumber,
        message: `Recorded direct repayment of ${formatINR(data.amount)} on advance ${advance.advanceNumber}${advance.status === "settled" ? " (settled)" : ""}`,
        sensitive: true,
      },
      session,
    );
    return { id: advance._id.toString(), status: advance.status };
  });
}

// ── Payroll integration ──────────────────────────────────────────────────

export type ScheduledRecovery = { advanceId: Types.ObjectId; advanceNumber: string; amountPaise: number };

/** Deductions due this month for an employee's advances, oldest advance first. */
export async function scheduledAdvanceRecoveries(
  employeeId: Types.ObjectId | string,
  month: string,
  session?: ClientSession,
): Promise<ScheduledRecovery[]> {
  const advances = await SalaryAdvanceModel.find({
    employee: new Types.ObjectId(String(employeeId)),
    status: "disbursed",
    recoveryStartMonth: { $lte: month },
    monthlyDeductionPaise: { $gt: 0 },
  })
    .sort({ disbursedAt: 1, _id: 1 })
    .session(session ?? null)
    .lean();
  return advances
    .map((a) => ({
      advanceId: a._id,
      advanceNumber: a.advanceNumber,
      amountPaise: Math.min(a.monthlyDeductionPaise ?? 0, advanceOutstanding(a)),
    }))
    .filter((r) => r.amountPaise > 0);
}

/** Spreads a (possibly capped) recovery total over the scheduled advances in order. */
export function allocateRecoveries(scheduled: readonly ScheduledRecovery[], total: number) {
  const out: { advance: Types.ObjectId; amountPaise: number }[] = [];
  let left = total;
  for (const s of scheduled) {
    if (left <= 0) break;
    const amount = Math.min(s.amountPaise, left);
    out.push({ advance: s.advanceId, amountPaise: amount });
    left -= amount;
  }
  return out;
}

/** Records payroll deductions against advances when a payslip is approved. */
export async function applyPayrollRecoveries(
  session: ClientSession,
  recoveries: readonly { advance: Types.ObjectId; amountPaise: number }[],
  payslip: { id: Types.ObjectId; month: string; date: Date },
  user: SessionUser,
) {
  for (const r of recoveries) {
    if (r.amountPaise <= 0) continue;
    const advance = await SalaryAdvanceModel.findById(r.advance).session(session);
    if (!advance || advance.status !== "disbursed") {
      throw new ConflictError("An advance on this payslip is no longer being recovered. Recalculate the payslip.");
    }
    if (r.amountPaise > advanceOutstanding(advance)) {
      throw new ConflictError(`Advance ${advance.advanceNumber} has only ${formatINR(advanceOutstanding(advance))} left to recover. Recalculate the payslip.`);
    }
    advance.recoveries.push({
      date: payslip.date,
      amountPaise: r.amountPaise,
      kind: "payroll",
      payslip: payslip.id,
      month: payslip.month,
      createdBy: new Types.ObjectId(user.id),
    });
    advance.recoveredPaise = (advance.recoveredPaise ?? 0) + r.amountPaise;
    if (advanceOutstanding(advance) === 0) {
      advance.status = "settled";
      advance.settledAt = new Date();
    }
    await advance.save({ session });
  }
}

/** Undoes the payroll deductions of a cancelled payslip. */
export async function revertPayrollRecoveries(session: ClientSession, payslipId: Types.ObjectId) {
  const advances = await SalaryAdvanceModel.find({ "recoveries.payslip": payslipId }).session(session);
  for (const advance of advances) {
    const removed = advance.recoveries.filter((r) => r.payslip?.toString() === payslipId.toString());
    const amount = removed.reduce((t, r) => t + r.amountPaise, 0);
    advance.recoveries.pull(...removed.map((r) => (r as unknown as { _id: Types.ObjectId })._id));
    advance.recoveredPaise = Math.max(0, (advance.recoveredPaise ?? 0) - amount);
    if (advance.status === "settled" && advanceOutstanding({ ...advance.toObject(), status: "disbursed" }) > 0) {
      advance.status = "disbursed";
      advance.settledAt = undefined;
    }
    await advance.save({ session });
  }
}

/** Active employees for the "request on behalf of" picker (HR only). */
export async function advanceEmployeeOptions(q: string): Promise<Option[]> {
  await connectToDatabase();
  const re = q ? new RegExp(escapeRegex(q.slice(0, 60)), "i") : null;
  const docs = await EmployeeModel.find(andFilters({ isActive: true }, re ? { $or: [{ fullName: re }, { employeeCode: re }] } : {}))
    .select("fullName employeeCode designation")
    .sort({ fullName: 1 })
    .limit(30)
    .lean();
  return docs.map((d) => ({ value: d._id.toString(), label: d.fullName, description: [d.employeeCode, d.designation].filter(Boolean).join(" · ") }));
}
