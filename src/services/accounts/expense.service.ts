import "server-only";
import { Types, type ClientSession } from "mongoose";
import { expenseAccountKey } from "@/lib/accounting/chart";
import {
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_LABELS,
  PAYMENT_METHOD_LABELS,
  type ExpenseCategory,
  type ExpenseStatus,
  type PaymentMethod,
} from "@/lib/constants";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { escapeRegex, paginated, skipFor } from "@/lib/list-params";
import { connectToDatabase, withTransaction } from "@/lib/mongodb";
import { hasPermission } from "@/lib/permissions";
import { startOfMonthIST } from "@/lib/utils/date";
import { formatINR } from "@/lib/utils/money";
import type { ExpenseFormData, PayExpenseData } from "@/lib/validations/expense";
import { ExpenseModel, type ExpenseDoc } from "@/models/expense";
import type { ListParams, Paginated, SessionUser } from "@/types";
import { logActivity } from "../activity.service";
import { attachFiles, fileInfos, type StoredFileInfo } from "../file.service";
import { isoOrNull, userNames } from "../lookup.service";
import { nextSimpleNumber } from "../numbering.service";
import { andFilters, toObjectId } from "../scope";
import { postJournal, reverseJournal, systemAccountId } from "./ledger.service";
import { assertSufficientBalance, resolveMoneyAccount } from "./money-accounts";
import { getAccountsSettings } from "./settings.service";
import { assertNotFuture, dateRangeMatch, moneyAccountNames, type DateRangeFilter } from "./income.service";

export const EXPENSE_SORTS = ["expenseDate", "totalPaise", "expenseNumber"] as const;
export type ExpenseSort = (typeof EXPENSE_SORTS)[number];

export type ExpenseFilters = DateRangeFilter & { category?: ExpenseCategory; status?: ExpenseStatus; vendor?: string };

export type ExpenseRow = {
  id: string;
  expenseNumber: string;
  category: ExpenseCategory;
  description: string;
  vendorName: string;
  billNumber: string;
  expenseDate: string;
  amountPaise: number;
  gstPaise: number;
  totalPaise: number;
  status: ExpenseStatus;
  method: PaymentMethod | null;
  accountName: string | null;
  paidAt: string | null;
  attachmentCount: number;
};

export type ExpenseDetail = ExpenseRow & {
  vendorPhone: string;
  vendorGstin: string;
  accountId: string | null;
  paymentReference: string;
  notes: string;
  attachments: StoredFileInfo[];
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewNote: string;
  cancelledAt: string | null;
  cancelReason: string;
  createdByName: string | null;
  createdAt: string;
};

function expenseFilter(filters: ExpenseFilters, q: string) {
  const base: Record<string, unknown> = {};
  if (filters.category) base.category = filters.category;
  if (filters.status) base.status = filters.status;
  if (filters.vendor) base.vendorName = new RegExp(`^${escapeRegex(filters.vendor)}$`, "i");
  const search = q
    ? (() => {
        const re = new RegExp(escapeRegex(q), "i");
        return { $or: [{ expenseNumber: re }, { description: re }, { vendorName: re }, { billNumber: re }, { paymentReference: re }] };
      })()
    : {};
  return andFilters(base, dateRangeMatch("expenseDate", filters), search);
}

async function toExpenseRows(docs: ExpenseDoc[]): Promise<ExpenseRow[]> {
  const accounts = await moneyAccountNames(docs.map((d) => d.account));
  return docs.map((d) => ({
    id: d._id.toString(),
    expenseNumber: d.expenseNumber,
    category: d.category as ExpenseCategory,
    description: d.description,
    vendorName: d.vendorName ?? "",
    billNumber: d.billNumber ?? "",
    expenseDate: d.expenseDate.toISOString(),
    amountPaise: d.amountPaise,
    gstPaise: d.gstPaise ?? 0,
    totalPaise: d.totalPaise,
    status: d.status as ExpenseStatus,
    method: (d.method as PaymentMethod | undefined) ?? null,
    accountName: d.account ? (accounts.get(d.account.toString()) ?? null) : null,
    paidAt: isoOrNull(d.paidAt),
    attachmentCount: d.attachments?.length ?? 0,
  }));
}

export async function listExpenses(_user: SessionUser, params: ListParams<ExpenseSort>, filters: ExpenseFilters = {}): Promise<Paginated<ExpenseRow>> {
  await connectToDatabase();
  const query = expenseFilter(filters, params.q);
  const sort: Record<string, 1 | -1> = { [params.sort]: params.dir === "asc" ? 1 : -1, _id: -1 };
  const [docs, total] = await Promise.all([
    ExpenseModel.find(query).sort(sort).skip(skipFor(params)).limit(params.pageSize).lean(),
    ExpenseModel.countDocuments(query),
  ]);
  return paginated(await toExpenseRows(docs as ExpenseDoc[]), total, params);
}

export async function expensesForExport(filters: ExpenseFilters, q = "", limit = 5000) {
  await connectToDatabase();
  const docs = await ExpenseModel.find(expenseFilter(filters, q)).sort({ expenseDate: 1, _id: 1 }).limit(limit).lean();
  return toExpenseRows(docs as ExpenseDoc[]);
}

export async function expenseSummary(now = new Date()) {
  await connectToDatabase();
  const monthStart = startOfMonthIST(now);
  const [row] = await ExpenseModel.aggregate<{ paidThisMonth: number; pendingApproval: number; pendingCount: number; approvedUnpaid: number; unpaidCount: number }>([
    { $match: { status: { $in: ["pending_approval", "approved", "paid"] } } },
    {
      $group: {
        _id: null,
        paidThisMonth: { $sum: { $cond: [{ $and: [{ $eq: ["$status", "paid"] }, { $gte: ["$paidAt", monthStart] }] }, "$totalPaise", 0] } },
        pendingApproval: { $sum: { $cond: [{ $eq: ["$status", "pending_approval"] }, "$totalPaise", 0] } },
        pendingCount: { $sum: { $cond: [{ $eq: ["$status", "pending_approval"] }, 1, 0] } },
        approvedUnpaid: { $sum: { $cond: [{ $eq: ["$status", "approved"] }, "$totalPaise", 0] } },
        unpaidCount: { $sum: { $cond: [{ $eq: ["$status", "approved"] }, 1, 0] } },
      },
    },
  ]);
  return row ?? { paidThisMonth: 0, pendingApproval: 0, pendingCount: 0, approvedUnpaid: 0, unpaidCount: 0 };
}

/**
 * Expenses by category for a period (by expense date). Rejected and
 * cancelled expenses are excluded; paid and unpaid are shown separately.
 */
export async function expenseCategoryReport(range: DateRangeFilter) {
  await connectToDatabase();
  const rows = await ExpenseModel.aggregate<{ _id: ExpenseCategory; amount: number; gst: number; total: number; paid: number; count: number }>([
    { $match: andFilters({ status: { $in: ["pending_approval", "approved", "paid"] } }, dateRangeMatch("expenseDate", range)) },
    {
      $group: {
        _id: "$category",
        amount: { $sum: "$amountPaise" },
        gst: { $sum: "$gstPaise" },
        total: { $sum: "$totalPaise" },
        paid: { $sum: { $cond: [{ $eq: ["$status", "paid"] }, "$totalPaise", 0] } },
        count: { $sum: 1 },
      },
    },
  ]);
  const map = new Map(rows.map((r) => [r._id, r]));
  return EXPENSE_CATEGORIES.map((category) => {
    const r = map.get(category);
    return {
      category,
      label: EXPENSE_CATEGORY_LABELS[category],
      amountPaise: r?.amount ?? 0,
      gstPaise: r?.gst ?? 0,
      totalPaise: r?.total ?? 0,
      paidPaise: r?.paid ?? 0,
      unpaidPaise: (r?.total ?? 0) - (r?.paid ?? 0),
      count: r?.count ?? 0,
    };
  });
}

export async function getExpense(_user: SessionUser, id: string): Promise<ExpenseDetail | null> {
  await connectToDatabase();
  if (!Types.ObjectId.isValid(id)) return null;
  const doc = (await ExpenseModel.findById(id).lean()) as ExpenseDoc | null;
  if (!doc) return null;
  const [[row], names, attachments] = await Promise.all([
    toExpenseRows([doc]),
    userNames([doc.createdBy, doc.reviewedBy]),
    fileInfos(doc.attachments ?? []),
  ]);
  return {
    ...row,
    vendorPhone: doc.vendorPhone ?? "",
    vendorGstin: doc.vendorGstin ?? "",
    accountId: doc.account?.toString() ?? null,
    paymentReference: doc.paymentReference ?? "",
    notes: doc.notes ?? "",
    attachments,
    reviewedByName: doc.reviewedBy ? (names.get(doc.reviewedBy.toString()) ?? null) : null,
    reviewedAt: isoOrNull(doc.reviewedAt),
    reviewNote: doc.reviewNote ?? "",
    cancelledAt: isoOrNull(doc.cancelledAt),
    cancelReason: doc.cancelReason ?? "",
    createdByName: names.get(doc.createdBy.toString()) ?? null,
    createdAt: doc.createdAt.toISOString(),
  };
}

type PayableExpense = {
  _id: Types.ObjectId;
  expenseNumber: string;
  category: string;
  description: string;
  vendorName?: string | null;
  amountPaise: number;
  gstPaise?: number | null;
  totalPaise: number;
};

/** Dr expense category (+ GST input), Cr bank/cash. */
async function postExpensePaid(session: ClientSession, expense: PayableExpense, pay: PayExpenseData, user: SessionUser) {
  assertNotFuture(pay.paidAt, "paidAt", "payment date");
  const money = await resolveMoneyAccount(session, pay.account, pay.method);
  await assertSufficientBalance(session, money, expense.totalPaise);
  const [expenseAccount, gstInput] = [
    await systemAccountId(expenseAccountKey(expense.category as ExpenseCategory), session),
    await systemAccountId("gst_input", session),
  ];
  const label = expense.vendorName || expense.description;
  await postJournal(session, {
    date: pay.paidAt,
    narration: `Expense ${expense.expenseNumber} — ${EXPENSE_CATEGORY_LABELS[expense.category as ExpenseCategory]}: ${expense.description}`.slice(0, 500),
    source: { type: "expense", id: expense._id, event: "paid", label: expense.expenseNumber },
    lines: [
      { account: expenseAccount, debitPaise: expense.amountPaise, memo: label },
      { account: gstInput, debitPaise: expense.gstPaise ?? 0, memo: label },
      { account: money.ledgerAccountId, creditPaise: expense.totalPaise, memo: label },
    ],
    user,
  });
  return money;
}

export async function createExpense(user: SessionUser, data: ExpenseFormData) {
  await connectToDatabase();
  const total = data.amount + data.gst;
  const canApprove = hasPermission(user, "expenses:approve");
  if (data.payNow && !canApprove) throw new ForbiddenError("Only an approver can record an expense as paid when entering it.");
  const settings = await getAccountsSettings();
  const limit = settings.accounting.expenseAutoApproveLimitPaise;
  const autoApproved = canApprove || (limit > 0 && total <= limit);

  return withTransaction(async (session) => {
    const id = new Types.ObjectId();
    const attachments = await attachFiles(session, user, data.attachments, "expense_bill", id);
    const [expense] = await ExpenseModel.create(
      [
        {
          _id: id,
          expenseNumber: await nextSimpleNumber("expense", session),
          category: data.category,
          description: data.description,
          vendorName: data.vendorName,
          vendorPhone: data.vendorPhone,
          vendorGstin: data.vendorGstin,
          billNumber: data.billNumber,
          expenseDate: data.expenseDate,
          amountPaise: data.amount,
          gstPaise: data.gst,
          totalPaise: total,
          status: autoApproved ? "approved" : "pending_approval",
          attachments,
          reviewedBy: autoApproved ? user.id : undefined,
          reviewedAt: autoApproved ? new Date() : undefined,
          reviewNote: autoApproved ? (canApprove ? "Entered by an approver" : "Within the auto-approval limit") : undefined,
          notes: data.notes,
          createdBy: user.id,
        },
      ],
      { session },
    );
    let paidLabel = "";
    if (data.payNow && data.paidAt && data.method) {
      const pay = { paidAt: data.paidAt, method: data.method, account: data.account, reference: data.paymentReference };
      const money = await postExpensePaid(session, expense, pay, user);
      expense.set({ status: "paid", paidAt: data.paidAt, method: data.method, account: money.financialAccountId, paymentReference: data.paymentReference });
      await expense.save({ session });
      paidLabel = ` and paid from ${money.name}`;
    }
    await logActivity(
      {
        actor: user,
        action: "expense.created",
        entityType: "expense",
        entityId: expense._id,
        entityLabel: expense.expenseNumber,
        message: `Recorded expense of ${formatINR(total)} (${EXPENSE_CATEGORY_LABELS[data.category]})${autoApproved ? " — approved" : " — awaiting approval"}${paidLabel}`,
        sensitive: true,
      },
      session,
    );
    return { id: expense._id.toString(), expenseNumber: expense.expenseNumber, status: expense.status as ExpenseStatus };
  });
}

/** Unpaid expenses can be edited; editing resets approval unless the editor can approve. */
export async function updateExpense(user: SessionUser, id: string, data: ExpenseFormData) {
  await connectToDatabase();
  return withTransaction(async (session) => {
    const expense = await ExpenseModel.findById(toObjectId(id, "Expense")).session(session);
    if (!expense) throw new NotFoundError("Expense");
    if (!["pending_approval", "approved"].includes(expense.status)) {
      throw new ConflictError(
        expense.status === "paid"
          ? "A paid expense is posted to the ledger and cannot be edited. Cancel it and record it again."
          : "This expense can no longer be edited.",
      );
    }
    const attachments = await attachFiles(session, user, data.attachments, "expense_bill", expense._id);
    const total = data.amount + data.gst;
    const amountChanged = expense.totalPaise !== total || expense.category !== data.category;
    expense.set({
      category: data.category,
      description: data.description,
      vendorName: data.vendorName,
      vendorPhone: data.vendorPhone,
      vendorGstin: data.vendorGstin,
      billNumber: data.billNumber,
      expenseDate: data.expenseDate,
      amountPaise: data.amount,
      gstPaise: data.gst,
      totalPaise: total,
      attachments,
      notes: data.notes,
    });
    if (amountChanged && expense.status === "approved" && !hasPermission(user, "expenses:approve")) {
      expense.set({ status: "pending_approval", reviewedBy: undefined, reviewedAt: undefined, reviewNote: "Changed after approval" });
    }
    await expense.save({ session });
    await logActivity(
      { actor: user, action: "expense.updated", entityType: "expense", entityId: expense._id, entityLabel: expense.expenseNumber, message: "Updated expense details", sensitive: true },
      session,
    );
    return { id: expense._id.toString(), status: expense.status as ExpenseStatus };
  });
}

export async function reviewExpense(user: SessionUser, id: string, decision: "approve" | "reject", note: string) {
  await connectToDatabase();
  if (!hasPermission(user, "expenses:approve")) throw new ForbiddenError();
  if (decision === "reject" && !note) throw new BadRequestError("Give a reason for rejecting.", { note: ["Reason is required"] });
  return withTransaction(async (session) => {
    const expense = await ExpenseModel.findById(toObjectId(id, "Expense")).session(session);
    if (!expense) throw new NotFoundError("Expense");
    if (expense.status !== "pending_approval") throw new ConflictError("Only expenses awaiting approval can be approved or rejected.");
    expense.set({ status: decision === "approve" ? "approved" : "rejected", reviewedBy: user.id, reviewedAt: new Date(), reviewNote: note });
    await expense.save({ session });
    await logActivity(
      {
        actor: user,
        action: decision === "approve" ? "expense.approved" : "expense.rejected",
        entityType: "expense",
        entityId: expense._id,
        entityLabel: expense.expenseNumber,
        message: `${decision === "approve" ? "Approved" : "Rejected"} expense of ${formatINR(expense.totalPaise)}${note ? `: ${note}` : ""}`,
        sensitive: true,
      },
      session,
    );
    return { id: expense._id.toString(), status: expense.status as ExpenseStatus };
  });
}

export async function payExpense(user: SessionUser, id: string, data: PayExpenseData) {
  await connectToDatabase();
  return withTransaction(async (session) => {
    const expense = await ExpenseModel.findById(toObjectId(id, "Expense")).session(session);
    if (!expense) throw new NotFoundError("Expense");
    if (expense.status === "pending_approval") throw new ConflictError("This expense must be approved before it is paid.");
    if (expense.status !== "approved") throw new ConflictError("Only approved, unpaid expenses can be paid.");
    const money = await postExpensePaid(session, expense, data, user);
    expense.set({ status: "paid", paidAt: data.paidAt, method: data.method, account: money.financialAccountId, paymentReference: data.reference });
    await expense.save({ session });
    await logActivity(
      {
        actor: user,
        action: "expense.paid",
        entityType: "expense",
        entityId: expense._id,
        entityLabel: expense.expenseNumber,
        message: `Paid ${formatINR(expense.totalPaise)} by ${PAYMENT_METHOD_LABELS[data.method]} from ${money.name}`,
        sensitive: true,
      },
      session,
    );
    return { id: expense._id.toString() };
  });
}

export async function cancelExpense(user: SessionUser, id: string, reason: string) {
  await connectToDatabase();
  return withTransaction(async (session) => {
    const expense = await ExpenseModel.findById(toObjectId(id, "Expense")).session(session);
    if (!expense) throw new NotFoundError("Expense");
    if (expense.status === "cancelled" || expense.status === "rejected") throw new ConflictError("This expense is already closed.");
    const wasPaid = expense.status === "paid";
    expense.set({ status: "cancelled", cancelledAt: new Date(), cancelReason: reason });
    await expense.save({ session });
    if (wasPaid) {
      await reverseJournal(session, {
        source: { type: "expense", id: expense._id, event: "paid" },
        date: new Date(),
        narration: `Expense ${expense.expenseNumber} cancelled: ${reason}`,
        user,
      });
    }
    await logActivity(
      {
        actor: user,
        action: "expense.cancelled",
        entityType: "expense",
        entityId: expense._id,
        entityLabel: expense.expenseNumber,
        message: `Cancelled expense ${expense.expenseNumber} of ${formatINR(expense.totalPaise)}${wasPaid ? " (payment reversed)" : ""}: ${reason}`,
        sensitive: true,
      },
      session,
    );
    return { id: expense._id.toString() };
  });
}

/** Distinct vendor names for the vendor filter. */
export async function expenseVendors(): Promise<string[]> {
  await connectToDatabase();
  const names = (await ExpenseModel.distinct("vendorName")) as string[];
  return names.filter(Boolean).sort((a, b) => a.localeCompare(b)).slice(0, 200);
}
