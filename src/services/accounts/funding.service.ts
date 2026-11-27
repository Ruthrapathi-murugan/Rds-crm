import "server-only";
import { Types } from "mongoose";
import { fundingCreditAccountKey } from "@/lib/accounting/chart";
import {
  FUNDING_TYPE_LABELS,
  FUNDING_TYPES,
  PAYMENT_METHOD_LABELS,
  type FundingStatus,
  type FundingType,
  type PaymentMethod,
} from "@/lib/constants";
import { ConflictError, NotFoundError } from "@/lib/errors";
import { escapeRegex, paginated, skipFor } from "@/lib/list-params";
import { connectToDatabase, withTransaction } from "@/lib/mongodb";
import { formatINR } from "@/lib/utils/money";
import type { FundingFormData, FundingRepaymentData, FundingUpdateData } from "@/lib/validations/funding";
import { FundingModel, type FundingDoc } from "@/models/funding";
import type { ListParams, Paginated, SessionUser } from "@/types";
import { logActivity } from "../activity.service";
import { attachFiles, fileInfos, type StoredFileInfo } from "../file.service";
import { isoOrNull, userNames } from "../lookup.service";
import { nextSimpleNumber } from "../numbering.service";
import { andFilters, toObjectId } from "../scope";
import { postJournal, reverseJournal, systemAccountId } from "./ledger.service";
import { assertSufficientBalance, resolveMoneyAccount } from "./money-accounts";
import { assertNotFuture, dateRangeMatch, moneyAccountNames, type DateRangeFilter } from "./income.service";

/** Capital (equity) vs borrowed (liability), from the posting rule. */
export function fundingNature(type: FundingType, repayable: boolean): "capital" | "borrowed" {
  const key = fundingCreditAccountKey(type, repayable);
  return key === "loans_payable" || key === "other_borrowings" ? "borrowed" : "capital";
}

export const FUNDING_SORTS = ["receivedAt", "amountPaise", "fundingNumber"] as const;
export type FundingSort = (typeof FUNDING_SORTS)[number];
export type FundingFilters = DateRangeFilter & { type?: FundingType; status?: FundingStatus };

export type FundingRow = {
  id: string;
  fundingNumber: string;
  type: FundingType;
  nature: "capital" | "borrowed";
  source: string;
  investorName: string;
  amountPaise: number;
  receivedAt: string;
  accountName: string | null;
  repayable: boolean;
  repaidPaise: number;
  outstandingPaise: number;
  interestRateBps: number;
  status: FundingStatus;
  loanId: string | null;
};

export type FundingDetail = FundingRow & {
  accountId: string | null;
  method: PaymentMethod;
  reference: string;
  repaymentTerms: string;
  purpose: string;
  notes: string;
  documents: StoredFileInfo[];
  repayments: { id: string; date: string; amountPaise: number; accountName: string | null; method: PaymentMethod; reference: string; notes: string }[];
  cancelledAt: string | null;
  cancelReason: string;
  createdByName: string | null;
  createdAt: string;
};

function fundingFilter(filters: FundingFilters, q: string) {
  const base: Record<string, unknown> = {};
  if (filters.type) base.type = filters.type;
  if (filters.status) base.status = filters.status;
  const re = q ? new RegExp(escapeRegex(q), "i") : null;
  return andFilters(
    base,
    dateRangeMatch("receivedAt", filters),
    re ? { $or: [{ fundingNumber: re }, { source: re }, { investorName: re }, { reference: re }, { purpose: re }] } : {},
  );
}

const outstandingOf = (d: { repayable?: boolean | null; amountPaise: number; repaidPaise?: number | null; status: string }) =>
  d.repayable && d.status !== "cancelled" ? Math.max(0, d.amountPaise - (d.repaidPaise ?? 0)) : 0;

async function toFundingRows(docs: FundingDoc[]): Promise<FundingRow[]> {
  const accounts = await moneyAccountNames(docs.map((d) => d.account));
  return docs.map((d) => ({
    id: d._id.toString(),
    fundingNumber: d.fundingNumber,
    type: d.type as FundingType,
    nature: fundingNature(d.type as FundingType, Boolean(d.repayable)),
    source: d.source,
    investorName: d.investorName,
    amountPaise: d.amountPaise,
    receivedAt: d.receivedAt.toISOString(),
    accountName: accounts.get(d.account.toString()) ?? null,
    repayable: Boolean(d.repayable),
    repaidPaise: d.repaidPaise ?? 0,
    outstandingPaise: outstandingOf(d),
    interestRateBps: d.interestRateBps ?? 0,
    status: d.status as FundingStatus,
    loanId: d.loan?.toString() ?? null,
  }));
}

export async function listFunding(_user: SessionUser, params: ListParams<FundingSort>, filters: FundingFilters = {}): Promise<Paginated<FundingRow>> {
  await connectToDatabase();
  const query = fundingFilter(filters, params.q);
  const sort: Record<string, 1 | -1> = { [params.sort]: params.dir === "asc" ? 1 : -1, _id: -1 };
  const [docs, total] = await Promise.all([
    FundingModel.find(query).sort(sort).skip(skipFor(params)).limit(params.pageSize).lean(),
    FundingModel.countDocuments(query),
  ]);
  return paginated(await toFundingRows(docs as FundingDoc[]), total, params);
}

export async function fundingForExport(filters: FundingFilters, q = "", limit = 5000) {
  await connectToDatabase();
  const docs = await FundingModel.find(fundingFilter(filters, q)).sort({ receivedAt: 1, _id: 1 }).limit(limit).lean();
  return toFundingRows(docs as FundingDoc[]);
}

/** Totals for the funding ledger (active and repaid funding; cancelled excluded). */
export async function fundingSummary() {
  await connectToDatabase();
  const docs = await FundingModel.find({ status: { $ne: "cancelled" } }).select("type repayable amountPaise repaidPaise status").lean();
  const byType = new Map<FundingType, { totalPaise: number; count: number }>();
  let total = 0;
  let capital = 0;
  let borrowed = 0;
  let outstanding = 0;
  for (const d of docs) {
    const type = d.type as FundingType;
    total += d.amountPaise;
    if (fundingNature(type, Boolean(d.repayable)) === "capital") capital += d.amountPaise;
    else borrowed += d.amountPaise;
    outstanding += outstandingOf(d);
    const t = byType.get(type) ?? { totalPaise: 0, count: 0 };
    t.totalPaise += d.amountPaise;
    t.count += 1;
    byType.set(type, t);
  }
  return {
    totalPaise: total,
    capitalPaise: capital,
    borrowedPaise: borrowed,
    outstandingPaise: outstanding,
    byType: FUNDING_TYPES.map((type) => ({ type, ...(byType.get(type) ?? { totalPaise: 0, count: 0 }) })),
  };
}

export async function getFunding(_user: SessionUser, id: string): Promise<FundingDetail | null> {
  await connectToDatabase();
  if (!Types.ObjectId.isValid(id)) return null;
  const doc = (await FundingModel.findById(id).lean()) as FundingDoc | null;
  if (!doc) return null;
  const [[row], names, documents, accounts] = await Promise.all([
    toFundingRows([doc]),
    userNames([doc.createdBy]),
    fileInfos(doc.documents ?? []),
    moneyAccountNames(doc.repayments.map((r) => r.account)),
  ]);
  return {
    ...row,
    accountId: doc.account.toString(),
    method: doc.method as PaymentMethod,
    reference: doc.reference ?? "",
    repaymentTerms: doc.repaymentTerms ?? "",
    purpose: doc.purpose ?? "",
    notes: doc.notes ?? "",
    documents,
    repayments: doc.repayments.map((r) => ({
      id: r._id.toString(),
      date: r.date.toISOString(),
      amountPaise: r.amountPaise,
      accountName: accounts.get(r.account.toString()) ?? null,
      method: r.method as PaymentMethod,
      reference: r.reference ?? "",
      notes: r.notes ?? "",
    })),
    cancelledAt: isoOrNull(doc.cancelledAt),
    cancelReason: doc.cancelReason ?? "",
    createdByName: names.get(doc.createdBy.toString()) ?? null,
    createdAt: doc.createdAt.toISOString(),
  };
}

export async function createFunding(user: SessionUser, data: FundingFormData) {
  await connectToDatabase();
  if (data.type === "business_loan") throw new ConflictError("Register business loans under Loan Management.");
  assertNotFuture(data.receivedAt, "receivedAt", "received date");
  return withTransaction(async (session) => {
    const id = new Types.ObjectId();
    const money = await resolveMoneyAccount(session, data.account, data.method);
    const documents = await attachFiles(session, user, data.documents, "funding_document", id, "documents");
    const [funding] = await FundingModel.create(
      [
        {
          _id: id,
          fundingNumber: await nextSimpleNumber("funding", session),
          type: data.type,
          source: data.source,
          investorName: data.investorName,
          amountPaise: data.amount,
          receivedAt: data.receivedAt,
          account: money.financialAccountId,
          method: data.method,
          reference: data.reference,
          interestRateBps: data.interestRate,
          repaymentTerms: data.repaymentTerms,
          purpose: data.purpose,
          repayable: data.repayable,
          documents,
          notes: data.notes,
          createdBy: user.id,
        },
      ],
      { session },
    );
    // Funding is never revenue: it credits capital (equity) or borrowings (liability).
    const credit = await systemAccountId(fundingCreditAccountKey(data.type, data.repayable), session);
    await postJournal(session, {
      date: data.receivedAt,
      narration: `${FUNDING_TYPE_LABELS[data.type]} ${funding.fundingNumber} from ${data.investorName}`,
      source: { type: "funding", id: funding._id, event: "received", label: funding.fundingNumber },
      lines: [
        { account: money.ledgerAccountId, debitPaise: data.amount, memo: data.investorName },
        { account: credit, creditPaise: data.amount, memo: data.investorName },
      ],
      user,
    });
    await logActivity(
      {
        actor: user,
        action: "funding.received",
        entityType: "funding",
        entityId: funding._id,
        entityLabel: funding.fundingNumber,
        message: `Recorded ${FUNDING_TYPE_LABELS[data.type].toLowerCase()} of ${formatINR(data.amount)} from ${data.investorName} into ${money.name}`,
        sensitive: true,
      },
      session,
    );
    return { id: funding._id.toString(), fundingNumber: funding.fundingNumber };
  });
}

export async function updateFunding(user: SessionUser, id: string, data: FundingUpdateData) {
  await connectToDatabase();
  return withTransaction(async (session) => {
    const funding = await FundingModel.findById(toObjectId(id, "Funding")).session(session);
    if (!funding) throw new NotFoundError("Funding");
    if (funding.loan) throw new ConflictError("Edit this funding from its loan in Loan Management.");
    const documents = await attachFiles(session, user, data.documents, "funding_document", funding._id, "documents");
    funding.set({
      source: data.source,
      investorName: data.investorName,
      reference: data.reference,
      interestRateBps: data.interestRate,
      repaymentTerms: data.repaymentTerms,
      purpose: data.purpose,
      documents,
      notes: data.notes,
    });
    await funding.save({ session });
    await logActivity(
      { actor: user, action: "funding.updated", entityType: "funding", entityId: funding._id, entityLabel: funding.fundingNumber, message: "Updated funding details", sensitive: true },
      session,
    );
    return { id: funding._id.toString() };
  });
}

/** Repays repayable funding: Dr Other Borrowings, Cr bank/cash. */
export async function addFundingRepayment(user: SessionUser, id: string, data: FundingRepaymentData) {
  await connectToDatabase();
  assertNotFuture(data.date, "date", "repayment date");
  return withTransaction(async (session) => {
    const funding = await FundingModel.findById(toObjectId(id, "Funding")).session(session);
    if (!funding) throw new NotFoundError("Funding");
    if (funding.loan) throw new ConflictError("Record loan repayments in Loan Management.");
    if (!funding.repayable) throw new ConflictError("This funding is capital, not a borrowing, so it has nothing to repay.");
    if (funding.status !== "active") throw new ConflictError("Only active funding can be repaid.");
    const outstanding = funding.amountPaise - (funding.repaidPaise ?? 0);
    if (data.amount > outstanding) {
      throw new ConflictError(`The repayment is more than the outstanding ${formatINR(outstanding)}.`);
    }
    const money = await resolveMoneyAccount(session, data.account, data.method);
    await assertSufficientBalance(session, money, data.amount);
    const repaymentId = new Types.ObjectId();
    funding.repayments.push({
      _id: repaymentId,
      date: data.date,
      amountPaise: data.amount,
      account: money.financialAccountId,
      method: data.method,
      reference: data.reference,
      notes: data.notes,
      createdBy: new Types.ObjectId(user.id),
    });
    funding.repaidPaise = (funding.repaidPaise ?? 0) + data.amount;
    if (funding.repaidPaise >= funding.amountPaise) funding.status = "repaid";
    await funding.save({ session });
    await postJournal(session, {
      date: data.date,
      narration: `Repayment of ${funding.fundingNumber} to ${funding.investorName}`,
      source: { type: "funding", id: funding._id, event: `repayment:${repaymentId.toString()}`, label: funding.fundingNumber },
      lines: [
        { account: await systemAccountId(fundingCreditAccountKey(funding.type as FundingType, true), session), debitPaise: data.amount },
        { account: money.ledgerAccountId, creditPaise: data.amount },
      ],
      user,
    });
    await logActivity(
      {
        actor: user,
        action: "funding.repaid",
        entityType: "funding",
        entityId: funding._id,
        entityLabel: funding.fundingNumber,
        message: `Repaid ${formatINR(data.amount)} by ${PAYMENT_METHOD_LABELS[data.method]} from ${money.name}; outstanding ${formatINR(funding.amountPaise - funding.repaidPaise)}`,
        sensitive: true,
      },
      session,
    );
    return { id: funding._id.toString(), status: funding.status as FundingStatus };
  });
}

export async function cancelFunding(user: SessionUser, id: string, reason: string) {
  await connectToDatabase();
  return withTransaction(async (session) => {
    const funding = await FundingModel.findById(toObjectId(id, "Funding")).session(session);
    if (!funding) throw new NotFoundError("Funding");
    if (funding.loan) throw new ConflictError("Cancel this funding from its loan in Loan Management.");
    if (funding.status === "cancelled") throw new ConflictError("This funding is already cancelled.");
    if (funding.repayments.length > 0) throw new ConflictError("Funding with repayments cannot be cancelled.");
    funding.set({ status: "cancelled", cancelledAt: new Date(), cancelReason: reason });
    await funding.save({ session });
    await reverseJournal(session, {
      source: { type: "funding", id: funding._id, event: "received" },
      date: new Date(),
      narration: `Funding ${funding.fundingNumber} cancelled: ${reason}`,
      user,
    });
    await logActivity(
      {
        actor: user,
        action: "funding.cancelled",
        entityType: "funding",
        entityId: funding._id,
        entityLabel: funding.fundingNumber,
        message: `Cancelled funding ${funding.fundingNumber} of ${formatINR(funding.amountPaise)}: ${reason}`,
        sensitive: true,
      },
      session,
    );
    return { id: funding._id.toString() };
  });
}
