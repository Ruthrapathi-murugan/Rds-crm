import "server-only";
import { Types } from "mongoose";
import { buildLoanSchedule } from "@/lib/accounting/loan-schedule";
import { INTEREST_METHOD_LABELS, PAYMENT_METHOD_LABELS, type InterestMethod, type LoanStatus, type PaymentMethod } from "@/lib/constants";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/errors";
import { escapeRegex, paginated, skipFor } from "@/lib/list-params";
import { connectToDatabase, withTransaction } from "@/lib/mongodb";
import { startOfDayIST, toDateInputValue } from "@/lib/utils/date";
import { formatBasisPoints, formatINR } from "@/lib/utils/money";
import type { LoanFormData, LoanRepaymentData, LoanUpdateData } from "@/lib/validations/loan";
import { FundingModel } from "@/models/funding";
import { LoanModel, type LoanDoc } from "@/models/loan";
import { LoanRepaymentModel } from "@/models/loan-repayment";
import type { ListParams, Paginated, SessionUser } from "@/types";
import { logActivity } from "../activity.service";
import { attachFiles, fileInfos, type StoredFileInfo } from "../file.service";
import { isoOrNull, userNames } from "../lookup.service";
import { nextSimpleNumber } from "../numbering.service";
import { andFilters, toObjectId } from "../scope";
import { postJournal, reverseJournal, systemAccountId } from "./ledger.service";
import { assertSufficientBalance, resolveMoneyAccount } from "./money-accounts";
import { assertNotFuture, moneyAccountNames } from "./income.service";

export const LOAN_SORTS = ["startDate", "principalPaise", "outstandingPaise", "loanNumber"] as const;
export type LoanSort = (typeof LOAN_SORTS)[number];

export type LoanRow = {
  id: string;
  loanNumber: string;
  lenderName: string;
  loanAccountNumber: string;
  principalPaise: number;
  interestRateBps: number;
  interestMethod: InterestMethod;
  tenureMonths: number;
  emiPaise: number;
  startDate: string;
  outstandingPaise: number;
  principalRepaidPaise: number;
  interestPaidPaise: number;
  status: LoanStatus;
  /** Next unpaid instalment (by schedule) while the loan is active. */
  nextDue: { installment: number; dueDate: string; emiPaise: number; overdue: boolean } | null;
};

export type LoanScheduleView = {
  installment: number;
  dueDate: string;
  openingPaise: number;
  principalPaise: number;
  interestPaise: number;
  emiPaise: number;
  closingPaise: number;
  state: "paid" | "overdue" | "due";
};

export type LoanRepaymentView = {
  id: string;
  installment: number | null;
  paidAt: string;
  principalPaise: number;
  interestPaise: number;
  totalPaise: number;
  accountName: string | null;
  method: PaymentMethod;
  reference: string;
  notes: string;
  status: "recorded" | "voided";
  voidReason: string;
};

export type LoanDetail = LoanRow & {
  lenderContact: string;
  firstEmiDate: string;
  disbursedToName: string | null;
  fundingId: string | null;
  fundingNumber: string | null;
  purpose: string;
  notes: string;
  closedAt: string | null;
  documents: StoredFileInfo[];
  schedule: LoanScheduleView[];
  repayments: LoanRepaymentView[];
  totalInterestPaise: number;
  createdByName: string | null;
  createdAt: string;
};

/** Instalments covered by recorded repayments that name an instalment number. */
async function paidInstallments(loanIds: Types.ObjectId[]) {
  const filter: Record<string, unknown> = { loan: { $in: loanIds }, status: "recorded", installment: { $type: "number" } };
  const rows = (await LoanRepaymentModel.find(filter).select("loan installment").lean()) as { loan: Types.ObjectId; installment?: number | null }[];
  const map = new Map<string, Set<number>>();
  for (const r of rows) {
    const set = map.get(r.loan.toString()) ?? new Set<number>();
    set.add(r.installment as number);
    map.set(r.loan.toString(), set);
  }
  return map;
}

function nextDueOf(d: LoanDoc, paid: Set<number>, today: Date): LoanRow["nextDue"] {
  if (d.status !== "active") return null;
  const row = d.schedule.find((s) => !paid.has(s.installment));
  if (!row) return null;
  return { installment: row.installment, dueDate: row.dueDate.toISOString(), emiPaise: row.emiPaise, overdue: row.dueDate.getTime() < today.getTime() };
}

async function toLoanRows(docs: LoanDoc[]): Promise<LoanRow[]> {
  const paid = await paidInstallments(docs.map((d) => d._id));
  const today = startOfDayIST(new Date());
  return docs.map((d) => ({
    id: d._id.toString(),
    loanNumber: d.loanNumber,
    lenderName: d.lenderName,
    loanAccountNumber: d.loanAccountNumber ?? "",
    principalPaise: d.principalPaise,
    interestRateBps: d.interestRateBps,
    interestMethod: d.interestMethod as InterestMethod,
    tenureMonths: d.tenureMonths,
    emiPaise: d.emiPaise,
    startDate: d.startDate.toISOString(),
    outstandingPaise: d.outstandingPaise ?? 0,
    principalRepaidPaise: d.principalRepaidPaise ?? 0,
    interestPaidPaise: d.interestPaidPaise ?? 0,
    status: d.status as LoanStatus,
    nextDue: nextDueOf(d, paid.get(d._id.toString()) ?? new Set(), today),
  }));
}

function loanFilter(filters: { status?: LoanStatus }, q: string) {
  const re = q ? new RegExp(escapeRegex(q), "i") : null;
  return andFilters(
    filters.status ? { status: filters.status } : {},
    re ? { $or: [{ loanNumber: re }, { lenderName: re }, { loanAccountNumber: re }, { purpose: re }] } : {},
  );
}

export async function listLoans(_user: SessionUser, params: ListParams<LoanSort>, filters: { status?: LoanStatus } = {}): Promise<Paginated<LoanRow>> {
  await connectToDatabase();
  const query = loanFilter(filters, params.q);
  const sort: Record<string, 1 | -1> = { [params.sort]: params.dir === "asc" ? 1 : -1, _id: -1 };
  const [docs, total] = await Promise.all([
    LoanModel.find(query).sort(sort).skip(skipFor(params)).limit(params.pageSize).lean(),
    LoanModel.countDocuments(query),
  ]);
  return paginated(await toLoanRows(docs as LoanDoc[]), total, params);
}

export async function loansForExport(filters: { status?: LoanStatus }, q = "") {
  await connectToDatabase();
  const docs = await LoanModel.find(loanFilter(filters, q)).sort({ startDate: 1 }).limit(2000).lean();
  return toLoanRows(docs as LoanDoc[]);
}

export async function loanSummary() {
  await connectToDatabase();
  const loans = await LoanModel.find({ status: "active" }).lean();
  const rows = await toLoanRows(loans as LoanDoc[]);
  return {
    activeCount: rows.length,
    outstandingPaise: rows.reduce((t, r) => t + r.outstandingPaise, 0),
    monthlyEmiPaise: rows.reduce((t, r) => t + r.emiPaise, 0),
    overdueCount: rows.filter((r) => r.nextDue?.overdue).length,
    interestPaidPaise: (await LoanModel.aggregate<{ total: number }>([{ $group: { _id: null, total: { $sum: "$interestPaidPaise" } } }]))[0]?.total ?? 0,
  };
}

export async function getLoan(_user: SessionUser, id: string): Promise<LoanDetail | null> {
  await connectToDatabase();
  if (!Types.ObjectId.isValid(id)) return null;
  const doc = (await LoanModel.findById(id).lean()) as LoanDoc | null;
  if (!doc) return null;
  const [[row], repayments, names, documents, funding] = await Promise.all([
    toLoanRows([doc]),
    LoanRepaymentModel.find({ loan: doc._id }).sort({ paidAt: 1, createdAt: 1 }).lean(),
    userNames([doc.createdBy]),
    fileInfos(doc.documents ?? []),
    doc.funding ? FundingModel.findById(doc.funding).select("fundingNumber").lean() : null,
  ]);
  const accounts = await moneyAccountNames([doc.disbursedTo, ...repayments.map((r) => r.account)]);
  const paid = new Set(repayments.filter((r) => r.status === "recorded" && r.installment).map((r) => r.installment as number));
  const today = startOfDayIST(new Date());
  return {
    ...row,
    lenderContact: doc.lenderContact ?? "",
    firstEmiDate: doc.firstEmiDate.toISOString(),
    disbursedToName: accounts.get(doc.disbursedTo.toString()) ?? null,
    fundingId: doc.funding?.toString() ?? null,
    fundingNumber: funding?.fundingNumber ?? null,
    purpose: doc.purpose ?? "",
    notes: doc.notes ?? "",
    closedAt: isoOrNull(doc.closedAt),
    documents,
    schedule: doc.schedule.map((s) => ({
      installment: s.installment,
      dueDate: s.dueDate.toISOString(),
      openingPaise: s.openingPaise,
      principalPaise: s.principalPaise,
      interestPaise: s.interestPaise,
      emiPaise: s.emiPaise,
      closingPaise: s.closingPaise,
      state: paid.has(s.installment) || doc.status === "closed" ? "paid" : s.dueDate.getTime() < today.getTime() ? "overdue" : "due",
    })),
    repayments: repayments.map((r) => ({
      id: r._id.toString(),
      installment: r.installment ?? null,
      paidAt: r.paidAt.toISOString(),
      principalPaise: r.principalPaise,
      interestPaise: r.interestPaise,
      totalPaise: r.totalPaise,
      accountName: accounts.get(r.account.toString()) ?? null,
      method: r.method as PaymentMethod,
      reference: r.reference ?? "",
      notes: r.notes ?? "",
      status: r.status as "recorded" | "voided",
      voidReason: r.voidReason ?? "",
    })),
    totalInterestPaise: doc.schedule.reduce((t, s) => t + s.interestPaise, 0),
    createdByName: names.get(doc.createdBy.toString()) ?? null,
    createdAt: doc.createdAt.toISOString(),
  };
}

/**
 * Registers a loan. In one transaction: the Loan with its computed
 * schedule, its Funding record (type business_loan, repayable) and the
 * journal crediting Loans Payable — the loan is never income.
 */
export async function createLoan(user: SessionUser, data: LoanFormData) {
  await connectToDatabase();
  assertNotFuture(data.startDate, "startDate", "loan start date");
  const schedule = buildLoanSchedule({
    principalPaise: data.principal,
    annualRateBps: data.interestRate,
    tenureMonths: data.tenureMonths,
    method: data.interestMethod,
    firstEmiKey: toDateInputValue(data.firstEmiDate),
  });
  return withTransaction(async (session) => {
    const loanId = new Types.ObjectId();
    const fundingId = new Types.ObjectId();
    const money = await resolveMoneyAccount(session, data.disbursedTo, data.method, "disbursedTo");
    const documents = await attachFiles(session, user, data.documents, "loan_document", loanId, "documents");
    const loanNumber = await nextSimpleNumber("loan", session);
    const fundingNumber = await nextSimpleNumber("funding", session);
    await FundingModel.create(
      [
        {
          _id: fundingId,
          fundingNumber,
          type: "business_loan",
          source: data.lenderName,
          investorName: data.lenderName,
          amountPaise: data.principal,
          receivedAt: data.startDate,
          account: money.financialAccountId,
          method: data.method,
          reference: data.reference,
          interestRateBps: data.interestRate,
          repaymentTerms: `${data.tenureMonths} monthly instalments of ${formatINR(schedule.emiPaise)} (${INTEREST_METHOD_LABELS[data.interestMethod]}, ${formatBasisPoints(data.interestRate)} p.a.)`,
          purpose: data.purpose,
          repayable: true,
          loan: loanId,
          createdBy: user.id,
        },
      ],
      { session },
    );
    const [loan] = await LoanModel.create(
      [
        {
          _id: loanId,
          loanNumber,
          lenderName: data.lenderName,
          lenderContact: data.lenderContact,
          loanAccountNumber: data.loanAccountNumber,
          principalPaise: data.principal,
          interestRateBps: data.interestRate,
          interestMethod: data.interestMethod,
          tenureMonths: data.tenureMonths,
          startDate: data.startDate,
          firstEmiDate: data.firstEmiDate,
          emiPaise: schedule.emiPaise,
          schedule: schedule.rows.map(({ dueKey: _dueKey, ...row }) => row),
          disbursedTo: money.financialAccountId,
          funding: fundingId,
          outstandingPaise: data.principal,
          purpose: data.purpose,
          documents,
          notes: data.notes,
          createdBy: user.id,
        },
      ],
      { session },
    );
    await postJournal(session, {
      date: data.startDate,
      narration: `Loan ${loanNumber} received from ${data.lenderName}`,
      source: { type: "funding", id: fundingId, event: "received", label: loanNumber },
      lines: [
        { account: money.ledgerAccountId, debitPaise: data.principal, memo: data.lenderName },
        { account: await systemAccountId("loans_payable", session), creditPaise: data.principal, memo: data.lenderName },
      ],
      user,
    });
    await logActivity(
      {
        actor: user,
        action: "loan.created",
        entityType: "loan",
        entityId: loan._id,
        entityLabel: loanNumber,
        message: `Registered loan of ${formatINR(data.principal)} from ${data.lenderName} at ${formatBasisPoints(data.interestRate)} for ${data.tenureMonths} months (EMI ${formatINR(schedule.emiPaise)})`,
        sensitive: true,
      },
      session,
    );
    return { id: loan._id.toString(), loanNumber };
  });
}

export async function updateLoan(user: SessionUser, id: string, data: LoanUpdateData) {
  await connectToDatabase();
  return withTransaction(async (session) => {
    const loan = await LoanModel.findById(toObjectId(id, "Loan")).session(session);
    if (!loan) throw new NotFoundError("Loan");
    const documents = await attachFiles(session, user, data.documents, "loan_document", loan._id, "documents");
    loan.set({ lenderName: data.lenderName, lenderContact: data.lenderContact, loanAccountNumber: data.loanAccountNumber, purpose: data.purpose, documents, notes: data.notes });
    await loan.save({ session });
    if (loan.funding) {
      await FundingModel.updateOne({ _id: loan.funding }, { $set: { source: data.lenderName, investorName: data.lenderName, purpose: data.purpose } }, { session });
    }
    await logActivity(
      { actor: user, action: "loan.updated", entityType: "loan", entityId: loan._id, entityLabel: loan.loanNumber, message: "Updated loan details", sensitive: true },
      session,
    );
    return { id: loan._id.toString() };
  });
}

/** Records an EMI or part-payment: Dr Loans Payable (principal) + Interest Expense, Cr bank/cash. */
export async function recordLoanRepayment(user: SessionUser, id: string, data: LoanRepaymentData) {
  await connectToDatabase();
  assertNotFuture(data.paidAt, "paidAt", "payment date");
  return withTransaction(async (session) => {
    const loan = await LoanModel.findById(toObjectId(id, "Loan")).session(session);
    if (!loan) throw new NotFoundError("Loan");
    if (loan.status !== "active") throw new ConflictError("Repayments can only be recorded on an active loan.");
    const outstanding = loan.outstandingPaise ?? 0;
    if (data.principal > outstanding) {
      throw new BadRequestError(`The principal is more than the outstanding ${formatINR(outstanding)}.`, {
        principal: [`At most ${formatINR(outstanding)}`],
      });
    }
    if (data.installment) {
      if (data.installment > loan.tenureMonths) throw new BadRequestError("That instalment is not in the schedule.", { installment: ["Not in the schedule"] });
      const taken = await LoanRepaymentModel.exists({ loan: loan._id, installment: data.installment, status: "recorded" }).session(session);
      if (taken) throw new ConflictError(`Instalment ${data.installment} is already recorded.`);
    }
    const total = data.principal + data.interest;
    const money = await resolveMoneyAccount(session, data.account, data.method);
    await assertSufficientBalance(session, money, total);
    const [repayment] = await LoanRepaymentModel.create(
      [
        {
          loan: loan._id,
          installment: data.installment ?? undefined,
          paidAt: data.paidAt,
          principalPaise: data.principal,
          interestPaise: data.interest,
          totalPaise: total,
          account: money.financialAccountId,
          method: data.method,
          reference: data.reference,
          notes: data.notes,
          createdBy: user.id,
        },
      ],
      { session },
    );
    loan.principalRepaidPaise = (loan.principalRepaidPaise ?? 0) + data.principal;
    loan.interestPaidPaise = (loan.interestPaidPaise ?? 0) + data.interest;
    loan.outstandingPaise = outstanding - data.principal;
    if (loan.outstandingPaise === 0) {
      loan.status = "closed";
      loan.closedAt = data.paidAt;
    }
    await loan.save({ session });
    if (loan.funding && data.principal > 0) {
      await FundingModel.updateOne(
        { _id: loan.funding },
        { $inc: { repaidPaise: data.principal }, $set: { status: loan.outstandingPaise === 0 ? "repaid" : "active" } },
        { session },
      );
    }
    await postJournal(session, {
      date: data.paidAt,
      narration: `Loan ${loan.loanNumber} repayment to ${loan.lenderName}${data.installment ? ` (EMI ${data.installment})` : ""}`,
      source: { type: "loan_repayment", id: repayment._id, event: "paid", label: loan.loanNumber },
      lines: [
        { account: await systemAccountId("loans_payable", session), debitPaise: data.principal, memo: "Principal" },
        { account: await systemAccountId("interest_expense", session), debitPaise: data.interest, memo: "Interest" },
        { account: money.ledgerAccountId, creditPaise: total },
      ],
      user,
    });
    await logActivity(
      {
        actor: user,
        action: "loan.repaid",
        entityType: "loan",
        entityId: loan._id,
        entityLabel: loan.loanNumber,
        message: `Paid ${formatINR(total)} (principal ${formatINR(data.principal)}, interest ${formatINR(data.interest)}) by ${PAYMENT_METHOD_LABELS[data.method]}; outstanding ${formatINR(loan.outstandingPaise)}${loan.status === "closed" ? " — loan closed" : ""}`,
        sensitive: true,
      },
      session,
    );
    return { id: repayment._id.toString(), status: loan.status as LoanStatus, outstandingPaise: loan.outstandingPaise };
  });
}

/** Voids a repayment: reverses its journal and restores the outstanding balance (reopening a closed loan). */
export async function voidLoanRepayment(user: SessionUser, loanId: string, repaymentId: string, reason: string) {
  await connectToDatabase();
  return withTransaction(async (session) => {
    const loan = await LoanModel.findById(toObjectId(loanId, "Loan")).session(session);
    if (!loan) throw new NotFoundError("Loan");
    const repayment = await LoanRepaymentModel.findOne({ _id: toObjectId(repaymentId, "Repayment"), loan: loan._id }).session(session);
    if (!repayment) throw new NotFoundError("Repayment");
    if (repayment.status === "voided") throw new ConflictError("This repayment is already voided.");
    if (loan.status === "cancelled") throw new ConflictError("This loan is cancelled.");
    repayment.set({ status: "voided", voidedAt: new Date(), voidedBy: user.id, voidReason: reason });
    await repayment.save({ session });
    loan.principalRepaidPaise = (loan.principalRepaidPaise ?? 0) - repayment.principalPaise;
    loan.interestPaidPaise = (loan.interestPaidPaise ?? 0) - repayment.interestPaise;
    loan.outstandingPaise = (loan.outstandingPaise ?? 0) + repayment.principalPaise;
    if (loan.status === "closed" && loan.outstandingPaise > 0) {
      loan.status = "active";
      loan.closedAt = undefined;
    }
    await loan.save({ session });
    if (loan.funding && repayment.principalPaise > 0) {
      await FundingModel.updateOne({ _id: loan.funding }, { $inc: { repaidPaise: -repayment.principalPaise }, $set: { status: "active" } }, { session });
    }
    await reverseJournal(session, {
      source: { type: "loan_repayment", id: repayment._id, event: "paid" },
      date: new Date(),
      narration: `Loan ${loan.loanNumber} repayment voided: ${reason}`,
      user,
    });
    await logActivity(
      {
        actor: user,
        action: "loan.repayment_voided",
        entityType: "loan",
        entityId: loan._id,
        entityLabel: loan.loanNumber,
        message: `Voided a repayment of ${formatINR(repayment.totalPaise)}: ${reason}`,
        sensitive: true,
      },
      session,
    );
    return { id: loan._id.toString(), status: loan.status as LoanStatus };
  });
}

/** Cancels a loan entered by mistake (no repayments): reverses the disbursement. */
export async function cancelLoan(user: SessionUser, id: string, reason: string) {
  await connectToDatabase();
  return withTransaction(async (session) => {
    const loan = await LoanModel.findById(toObjectId(id, "Loan")).session(session);
    if (!loan) throw new NotFoundError("Loan");
    if (loan.status === "cancelled") throw new ConflictError("This loan is already cancelled.");
    if (await LoanRepaymentModel.exists({ loan: loan._id, status: "recorded" }).session(session)) {
      throw new ConflictError("Void the recorded repayments before cancelling this loan.");
    }
    loan.set({ status: "cancelled", outstandingPaise: 0 });
    await loan.save({ session });
    if (loan.funding) {
      await FundingModel.updateOne({ _id: loan.funding }, { $set: { status: "cancelled", cancelledAt: new Date(), cancelReason: reason } }, { session });
      await reverseJournal(session, {
        source: { type: "funding", id: loan.funding, event: "received" },
        date: new Date(),
        narration: `Loan ${loan.loanNumber} cancelled: ${reason}`,
        user,
      });
    }
    await logActivity(
      { actor: user, action: "loan.cancelled", entityType: "loan", entityId: loan._id, entityLabel: loan.loanNumber, message: `Cancelled loan ${loan.loanNumber}: ${reason}`, sensitive: true },
      session,
    );
    return { id: loan._id.toString() };
  });
}

/** Default principal/interest split for the next unpaid instalment (or the last schedule row's figures). */
export function suggestedRepayment(loan: LoanDetail) {
  const next = loan.schedule.find((s) => s.state !== "paid");
  if (!next) return { installment: null, principalPaise: Math.min(loan.outstandingPaise, loan.emiPaise), interestPaise: 0 };
  return { installment: next.installment, principalPaise: Math.min(next.principalPaise, loan.outstandingPaise), interestPaise: next.interestPaise };
}
