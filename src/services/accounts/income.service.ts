import "server-only";
import { Types, type ClientSession } from "mongoose";
import { addDays } from "date-fns";
import { incomeAccountKey } from "@/lib/accounting/chart";
import {
  INCOME_CATEGORIES,
  INCOME_CATEGORY_LABELS,
  PAYMENT_METHOD_LABELS,
  type IncomeCategory,
  type IncomeStatus,
  type JournalSourceType,
  type PaymentMethod,
} from "@/lib/constants";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/errors";
import { escapeRegex, paginated, skipFor } from "@/lib/list-params";
import { connectToDatabase, withTransaction } from "@/lib/mongodb";
import { startOfDayIST, startOfMonthIST } from "@/lib/utils/date";
import { formatINR } from "@/lib/utils/money";
import type { IncomeFormData, MarkIncomeReceivedData } from "@/lib/validations/income";
import { CustomerModel } from "@/models/customer";
import { FinancialAccountModel } from "@/models/financial-account";
import { IncomeModel, type IncomeDoc } from "@/models/income";
import { JournalEntryModel } from "@/models/journal-entry";
import { LedgerAccountModel } from "@/models/ledger-account";
import { ProjectModel } from "@/models/project";
import type { ListParams, Paginated, SessionUser } from "@/types";
import { logActivity } from "../activity.service";
import { attachFiles, fileInfos, type StoredFileInfo } from "../file.service";
import { isoOrNull, userNames } from "../lookup.service";
import { nextSimpleNumber } from "../numbering.service";
import { andFilters, toObjectId } from "../scope";
import { postJournal, reverseJournal, systemAccountId } from "./ledger.service";
import { resolveMoneyAccount } from "./money-accounts";

// ── Helpers shared by the income, expense, funding and loan services ────

export type DateRangeFilter = { from?: Date | null; to?: Date | null };

export function dateRangeMatch(field: string, range: DateRangeFilter): Record<string, unknown> {
  if (!range.from && !range.to) return {};
  return { [field]: { ...(range.from ? { $gte: range.from } : {}), ...(range.to ? { $lte: range.to } : {}) } };
}

/** Rejects dates after today (IST): money cannot have moved in the future. */
export function assertNotFuture(date: Date, field: string, what = "date") {
  if (date.getTime() >= addDays(startOfDayIST(new Date()), 1).getTime()) {
    throw new BadRequestError(`The ${what} cannot be in the future.`, { [field]: [`The ${what} cannot be in the future`] });
  }
}

export async function moneyAccountNames(ids: (Types.ObjectId | string | null | undefined)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  if (unique.length === 0) return new Map();
  const docs = await FinancialAccountModel.find({ _id: { $in: unique } }).select("name").lean();
  return new Map(docs.map((d) => [d._id.toString(), d.name]));
}

export type SourceJournalEntry = {
  id: string;
  entryNumber: string;
  date: string;
  narration: string;
  event: string;
  reversal: boolean;
  reversed: boolean;
  lines: { account: string; code: string; debitPaise: number; creditPaise: number }[];
};

/** Ledger entries posted for a record (and its reversals), oldest first — shown on detail pages. */
export async function journalEntriesForSource(type: JournalSourceType, ids: (string | Types.ObjectId)[]): Promise<SourceJournalEntry[]> {
  await connectToDatabase();
  const objectIds = ids.map((id) => new Types.ObjectId(String(id)));
  const entries = await JournalEntryModel.find({ "source.type": type, "source.id": { $in: objectIds } })
    .sort({ date: 1, createdAt: 1 })
    .lean();
  const accountIds = [...new Set(entries.flatMap((e) => e.lines.map((l) => l.account.toString())))];
  const accounts = await LedgerAccountModel.find({ _id: { $in: accountIds } }).select("name code").lean();
  const byId = new Map(accounts.map((a) => [a._id.toString(), a]));
  return entries.map((e) => ({
    id: e._id.toString(),
    entryNumber: e.entryNumber,
    date: e.date.toISOString(),
    narration: e.narration,
    event: e.source?.event ?? "",
    reversal: Boolean(e.reversalOf),
    reversed: Boolean(e.reversedBy),
    lines: e.lines.map((l) => ({
      account: byId.get(l.account.toString())?.name ?? "Unknown account",
      code: byId.get(l.account.toString())?.code ?? "",
      debitPaise: l.debitPaise ?? 0,
      creditPaise: l.creditPaise ?? 0,
    })),
  }));
}

// ── Income ───────────────────────────────────────────────────────────────

export const INCOME_SORTS = ["date", "amountPaise", "incomeNumber"] as const;
export type IncomeSort = (typeof INCOME_SORTS)[number];

export type IncomeFilters = DateRangeFilter & { category?: IncomeCategory; status?: IncomeStatus; customer?: string };

export type IncomeRow = {
  id: string;
  incomeNumber: string;
  category: IncomeCategory;
  clientName: string;
  customerId: string | null;
  projectId: string | null;
  projectName: string | null;
  serviceReference: string;
  amountPaise: number;
  date: string;
  method: PaymentMethod;
  accountName: string | null;
  invoiceNumber: string;
  status: IncomeStatus;
};

export type IncomeDetail = IncomeRow & {
  accountId: string | null;
  reference: string;
  remarks: string;
  receipt: StoredFileInfo | null;
  receivedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string;
  createdByName: string | null;
  createdAt: string;
};

function incomeFilter(filters: IncomeFilters) {
  const base: Record<string, unknown> = {};
  if (filters.category) base.category = filters.category;
  if (filters.status) base.status = filters.status;
  if (filters.customer && Types.ObjectId.isValid(filters.customer)) base.customer = new Types.ObjectId(filters.customer);
  return andFilters(base, dateRangeMatch("date", filters));
}

async function incomeSearch(q: string) {
  if (!q) return {};
  const re = new RegExp(escapeRegex(q), "i");
  const customers = await CustomerModel.find({ $or: [{ name: re }, { businessName: re }] }).select("_id").limit(200).lean();
  return {
    $or: [
      { incomeNumber: re },
      { clientName: re },
      { invoiceNumber: re },
      { reference: re },
      { serviceReference: re },
      { customer: { $in: customers.map((c) => c._id) } },
    ],
  };
}

async function toIncomeRows(docs: IncomeDoc[]): Promise<IncomeRow[]> {
  const customerIds = [...new Set(docs.map((d) => d.customer?.toString()).filter(Boolean))];
  const projectIds = [...new Set(docs.map((d) => d.project?.toString()).filter(Boolean))];
  const [customers, projects, accounts] = await Promise.all([
    CustomerModel.find({ _id: { $in: customerIds } }).select("name businessName").lean(),
    ProjectModel.find({ _id: { $in: projectIds } }).select("name").lean(),
    moneyAccountNames(docs.map((d) => d.account)),
  ]);
  const cName = new Map(customers.map((c) => [c._id.toString(), c.businessName || c.name]));
  const pName = new Map(projects.map((p) => [p._id.toString(), p.name]));
  return docs.map((d) => ({
    id: d._id.toString(),
    incomeNumber: d.incomeNumber,
    category: d.category as IncomeCategory,
    clientName: (d.customer ? cName.get(d.customer.toString()) : null) ?? d.clientName ?? "",
    customerId: d.customer?.toString() ?? null,
    projectId: d.project?.toString() ?? null,
    projectName: d.project ? (pName.get(d.project.toString()) ?? null) : null,
    serviceReference: d.serviceReference ?? "",
    amountPaise: d.amountPaise,
    date: d.date.toISOString(),
    method: d.method as PaymentMethod,
    accountName: d.account ? (accounts.get(d.account.toString()) ?? null) : null,
    invoiceNumber: d.invoiceNumber ?? "",
    status: d.status as IncomeStatus,
  }));
}

export async function listIncome(_user: SessionUser, params: ListParams<IncomeSort>, filters: IncomeFilters = {}): Promise<Paginated<IncomeRow>> {
  await connectToDatabase();
  const query = andFilters(incomeFilter(filters), await incomeSearch(params.q));
  const sort: Record<string, 1 | -1> = { [params.sort]: params.dir === "asc" ? 1 : -1, _id: -1 };
  const [docs, total] = await Promise.all([
    IncomeModel.find(query).sort(sort).skip(skipFor(params)).limit(params.pageSize).lean(),
    IncomeModel.countDocuments(query),
  ]);
  return paginated(await toIncomeRows(docs as IncomeDoc[]), total, params);
}

/** Every matching row (capped) for exports. */
export async function incomeForExport(filters: IncomeFilters, q = "", limit = 5000): Promise<IncomeRow[]> {
  await connectToDatabase();
  const docs = await IncomeModel.find(andFilters(incomeFilter(filters), await incomeSearch(q)))
    .sort({ date: 1, _id: 1 })
    .limit(limit)
    .lean();
  return toIncomeRows(docs as IncomeDoc[]);
}

export async function incomeSummary(filters: IncomeFilters = {}, now = new Date()) {
  await connectToDatabase();
  const monthStart = startOfMonthIST(now);
  const [row] = await IncomeModel.aggregate<{ received: number; pending: number; thisMonth: number; count: number }>([
    { $match: incomeFilter({ ...filters, status: undefined }) },
    {
      $group: {
        _id: null,
        received: { $sum: { $cond: [{ $eq: ["$status", "received"] }, "$amountPaise", 0] } },
        pending: { $sum: { $cond: [{ $eq: ["$status", "pending"] }, "$amountPaise", 0] } },
        thisMonth: {
          $sum: { $cond: [{ $and: [{ $eq: ["$status", "received"] }, { $gte: ["$date", monthStart] }] }, "$amountPaise", 0] },
        },
        count: { $sum: { $cond: [{ $ne: ["$status", "cancelled"] }, 1, 0] } },
      },
    },
  ]);
  return row ?? { received: 0, pending: 0, thisMonth: 0, count: 0 };
}

export async function incomeByCategory(range: DateRangeFilter) {
  await connectToDatabase();
  const rows = await IncomeModel.aggregate<{ _id: IncomeCategory; total: number; count: number }>([
    { $match: andFilters({ status: "received" }, dateRangeMatch("date", range)) },
    { $group: { _id: "$category", total: { $sum: "$amountPaise" }, count: { $sum: 1 } } },
  ]);
  const map = new Map(rows.map((r) => [r._id, r]));
  return INCOME_CATEGORIES.map((category) => ({ category, totalPaise: map.get(category)?.total ?? 0, count: map.get(category)?.count ?? 0 }));
}

export async function getIncome(_user: SessionUser, id: string): Promise<IncomeDetail | null> {
  await connectToDatabase();
  if (!Types.ObjectId.isValid(id)) return null;
  const doc = (await IncomeModel.findById(id).lean()) as IncomeDoc | null;
  if (!doc) return null;
  const [[row], names, receipt] = await Promise.all([toIncomeRows([doc]), userNames([doc.createdBy]), fileInfos([doc.receipt])]);
  return {
    ...row,
    accountId: doc.account?.toString() ?? null,
    reference: doc.reference ?? "",
    remarks: doc.remarks ?? "",
    receipt: receipt[0] ?? null,
    receivedAt: isoOrNull(doc.receivedAt),
    cancelledAt: isoOrNull(doc.cancelledAt),
    cancelReason: doc.cancelReason ?? "",
    createdByName: names.get(doc.createdBy.toString()) ?? null,
    createdAt: doc.createdAt.toISOString(),
  };
}

async function assertClientRefs(data: IncomeFormData, session: ClientSession) {
  if (data.customer) {
    const customer = await CustomerModel.findById(toObjectId(data.customer, "Customer")).session(session).lean();
    if (!customer) throw new BadRequestError("The selected customer does not exist.", { customer: ["Choose a customer"] });
  }
  if (data.project) {
    const project = await ProjectModel.findById(toObjectId(data.project, "Project")).session(session).lean();
    if (!project) throw new BadRequestError("The selected project does not exist.", { project: ["Choose a project"] });
    if (data.customer && project.customer.toString() !== data.customer) {
      throw new BadRequestError("The project belongs to a different customer.", { project: ["Choose a project of this customer"] });
    }
  }
}

async function postIncomeReceived(
  session: ClientSession,
  income: { _id: Types.ObjectId; incomeNumber: string; category: string; amountPaise: number },
  date: Date,
  bankLedgerId: Types.ObjectId,
  label: string,
  user: SessionUser,
) {
  const incomeAccount = await systemAccountId(incomeAccountKey(income.category as IncomeCategory), session);
  await postJournal(session, {
    date,
    narration: `Income ${income.incomeNumber} — ${INCOME_CATEGORY_LABELS[income.category as IncomeCategory]} from ${label}`,
    source: { type: "income", id: income._id, event: "received", label: income.incomeNumber },
    lines: [
      { account: bankLedgerId, debitPaise: income.amountPaise, memo: label },
      { account: incomeAccount, creditPaise: income.amountPaise, memo: label },
    ],
    user,
  });
}

async function payerLabel(data: { customer: string | null; clientName: string }, session: ClientSession) {
  if (data.customer) {
    const c = await CustomerModel.findById(data.customer).select("name businessName").session(session).lean();
    if (c) return c.businessName || c.name;
  }
  return data.clientName || "client";
}

export async function createIncome(user: SessionUser, data: IncomeFormData) {
  await connectToDatabase();
  if (data.status === "received") assertNotFuture(data.date, "date", "received date");
  const result = await withTransaction(async (session) => {
    await assertClientRefs(data, session);
    const id = new Types.ObjectId();
    const money = data.status === "received" || data.account ? await resolveMoneyAccount(session, data.account, data.method) : null;
    const receipt = data.receipt ? (await attachFiles(session, user, [data.receipt], "income_receipt", id, "receipt"))[0] : undefined;
    const [income] = await IncomeModel.create(
      [
        {
          _id: id,
          incomeNumber: await nextSimpleNumber("income", session),
          category: data.category,
          customer: data.customer ?? undefined,
          project: data.project ?? undefined,
          clientName: data.customer ? "" : data.clientName,
          serviceReference: data.serviceReference,
          amountPaise: data.amount,
          date: data.date,
          method: data.method,
          account: money?.financialAccountId,
          invoiceNumber: data.invoiceNumber,
          reference: data.reference,
          status: data.status,
          receivedAt: data.status === "received" ? data.date : undefined,
          remarks: data.remarks,
          receipt,
          createdBy: user.id,
        },
      ],
      { session },
    );
    const label = await payerLabel(data, session);
    if (data.status === "received" && money) {
      await postIncomeReceived(session, income, data.date, money.ledgerAccountId, label, user);
    }
    await logActivity(
      {
        actor: user,
        action: "income.created",
        entityType: "income",
        entityId: income._id,
        entityLabel: income.incomeNumber,
        message: `Recorded ${data.status === "received" ? "income received" : "pending income"} of ${formatINR(data.amount)} from ${label} (${INCOME_CATEGORY_LABELS[data.category]})`,
        sensitive: true,
      },
      session,
    );
    return { id: income._id.toString(), incomeNumber: income.incomeNumber };
  });
  return result;
}

/**
 * Pending income can be edited freely. Received income is already in the
 * ledger, so only non-financial details may change; amount, category,
 * date, method or account changes need a cancellation and a new entry.
 */
export async function updateIncome(user: SessionUser, id: string, data: IncomeFormData) {
  await connectToDatabase();
  return withTransaction(async (session) => {
    const income = await IncomeModel.findById(toObjectId(id, "Income")).session(session);
    if (!income) throw new NotFoundError("Income");
    if (income.status === "cancelled") throw new ConflictError("Cancelled income cannot be edited.");
    await assertClientRefs(data, session);
    if (income.status === "received") {
      const changed =
        income.amountPaise !== data.amount ||
        income.category !== data.category ||
        income.method !== data.method ||
        income.date.getTime() !== data.date.getTime() ||
        (data.account && income.account?.toString() !== data.account);
      if (changed) {
        throw new ConflictError(
          "This income is already posted to the ledger. To change the amount, category, date, method or account, cancel it and record it again.",
        );
      }
    }
    const receipt = data.receipt ? (await attachFiles(session, user, [data.receipt], "income_receipt", income._id, "receipt"))[0] : undefined;
    income.set({
      customer: data.customer ?? undefined,
      project: data.project ?? undefined,
      clientName: data.customer ? "" : data.clientName,
      serviceReference: data.serviceReference,
      invoiceNumber: data.invoiceNumber,
      reference: data.reference,
      remarks: data.remarks,
      receipt,
    });
    if (income.status === "pending") {
      const money = data.account ? await resolveMoneyAccount(session, data.account, data.method) : null;
      income.set({ category: data.category, amountPaise: data.amount, date: data.date, method: data.method, account: money?.financialAccountId });
    }
    await income.save({ session });
    await logActivity(
      { actor: user, action: "income.updated", entityType: "income", entityId: income._id, entityLabel: income.incomeNumber, message: "Updated income details", sensitive: true },
      session,
    );
    return { id: income._id.toString() };
  });
}

export async function markIncomeReceived(user: SessionUser, id: string, data: MarkIncomeReceivedData) {
  await connectToDatabase();
  assertNotFuture(data.date, "date", "received date");
  return withTransaction(async (session) => {
    const income = await IncomeModel.findById(toObjectId(id, "Income")).session(session);
    if (!income) throw new NotFoundError("Income");
    if (income.status !== "pending") throw new ConflictError("Only pending income can be marked as received.");
    const money = await resolveMoneyAccount(session, data.account ?? income.account, data.method);
    income.set({
      status: "received",
      receivedAt: data.date,
      date: data.date,
      method: data.method,
      account: money.financialAccountId,
      reference: data.reference || income.reference,
    });
    await income.save({ session });
    const label = await payerLabel({ customer: income.customer?.toString() ?? null, clientName: income.clientName ?? "" }, session);
    await postIncomeReceived(session, income, data.date, money.ledgerAccountId, label, user);
    await logActivity(
      {
        actor: user,
        action: "income.received",
        entityType: "income",
        entityId: income._id,
        entityLabel: income.incomeNumber,
        message: `Received ${formatINR(income.amountPaise)} by ${PAYMENT_METHOD_LABELS[data.method]} into ${money.name}`,
        sensitive: true,
      },
      session,
    );
    return { id: income._id.toString() };
  });
}

export async function cancelIncome(user: SessionUser, id: string, reason: string) {
  await connectToDatabase();
  return withTransaction(async (session) => {
    const income = await IncomeModel.findById(toObjectId(id, "Income")).session(session);
    if (!income) throw new NotFoundError("Income");
    if (income.status === "cancelled") throw new ConflictError("This income is already cancelled.");
    const wasReceived = income.status === "received";
    income.set({ status: "cancelled", cancelledAt: new Date(), cancelReason: reason });
    await income.save({ session });
    if (wasReceived) {
      await reverseJournal(session, {
        source: { type: "income", id: income._id, event: "received" },
        date: new Date(),
        narration: `Income ${income.incomeNumber} cancelled: ${reason}`,
        user,
      });
    }
    await logActivity(
      {
        actor: user,
        action: "income.cancelled",
        entityType: "income",
        entityId: income._id,
        entityLabel: income.incomeNumber,
        message: `Cancelled income ${income.incomeNumber} of ${formatINR(income.amountPaise)}: ${reason}`,
        sensitive: true,
      },
      session,
    );
    return { id: income._id.toString() };
  });
}
