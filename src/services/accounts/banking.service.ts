import "server-only";
import { Types, type ClientSession } from "mongoose";
import {
  BANK_TRANSACTION_TYPE_LABELS,
  type BankTransactionType,
  type FinancialAccountType,
  type JournalSourceType,
  type LedgerAccountType,
  type PaymentMethod,
} from "@/lib/constants";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/errors";
import { escapeRegex, paginated, skipFor } from "@/lib/list-params";
import { connectToDatabase, withTransaction } from "@/lib/mongodb";
import { endOfDayIST } from "@/lib/utils/date";
import { formatINR } from "@/lib/utils/money";
import type { BankTransactionFormData, MoneyAccountFormData, ReconcileData } from "@/lib/validations/banking";
import { AccountsSettingsModel } from "@/models/accounts-settings";
import { BankTransactionModel, type BankTransactionDoc } from "@/models/bank-transaction";
import { FinancialAccountModel, type FinancialAccountDoc } from "@/models/financial-account";
import { JournalEntryModel } from "@/models/journal-entry";
import { LedgerAccountModel } from "@/models/ledger-account";
import type { ListParams, Paginated, SessionUser } from "@/types";
import { logActivity } from "../activity.service";
import { userNames } from "../lookup.service";
import { nextSimpleNumber } from "../numbering.service";
import { toObjectId } from "../scope";
import { assertLedgerAccount, postJournal, reverseJournal } from "./ledger.service";
import {
  assertSufficientBalance,
  createMoneyAccountInSession,
  ledgerAccountBalances,
  maskAccountNumber,
  moneyAccountBalances,
  resolveMoneyAccount,
  type ResolvedMoneyAccount,
} from "./money-accounts";

// ── Accounts ─────────────────────────────────────────────────────────────

export type MoneyAccountRow = {
  id: string;
  name: string;
  type: FinancialAccountType;
  bankName: string;
  accountHolderName: string;
  accountNumber: string;
  accountNumberMasked: string;
  ifsc: string;
  branch: string;
  upiId: string;
  notes: string;
  openingBalancePaise: number;
  openingDate: string;
  ledgerAccountId: string;
  isActive: boolean;
  isDefault: boolean;
  balancePaise: number;
  lastReconciledAt: string | null;
  lastReconciledStatementDate: string | null;
  lastReconciledBalancePaise: number | null;
};

async function defaultIds() {
  const settings = await AccountsSettingsModel.findOne({ key: "default" }).select("accounting").lean();
  return new Set(
    [settings?.accounting?.defaultBankAccount, settings?.accounting?.defaultCashAccount].filter(Boolean).map(String),
  );
}

function toRow(doc: FinancialAccountDoc, balancePaise: number, defaults: Set<string>): MoneyAccountRow {
  return {
    id: doc._id.toString(),
    name: doc.name,
    type: doc.type as FinancialAccountType,
    bankName: doc.bankName ?? "",
    accountHolderName: doc.accountHolderName ?? "",
    accountNumber: doc.accountNumber ?? "",
    accountNumberMasked: maskAccountNumber(doc.accountNumber),
    ifsc: doc.ifsc ?? "",
    branch: doc.branch ?? "",
    upiId: doc.upiId ?? "",
    notes: doc.notes ?? "",
    openingBalancePaise: doc.openingBalancePaise ?? 0,
    openingDate: doc.openingDate.toISOString(),
    ledgerAccountId: doc.ledgerAccount.toString(),
    isActive: Boolean(doc.isActive),
    isDefault: defaults.has(doc._id.toString()),
    balancePaise,
    lastReconciledAt: doc.lastReconciledAt?.toISOString() ?? null,
    lastReconciledStatementDate: doc.lastReconciledStatementDate?.toISOString() ?? null,
    lastReconciledBalancePaise: doc.lastReconciledAt ? (doc.lastReconciledBalancePaise ?? 0) : null,
  };
}

/** Every bank and cash account with its current balance. Active first. */
export async function listMoneyAccounts(): Promise<MoneyAccountRow[]> {
  await connectToDatabase();
  const [docs, balances, defaults] = await Promise.all([
    FinancialAccountModel.find().sort({ isActive: -1, type: 1, name: 1 }).lean(),
    moneyAccountBalances({ includeInactive: true }),
    defaultIds(),
  ]);
  const byId = new Map(balances.map((b) => [b.id, b.balancePaise]));
  return (docs as FinancialAccountDoc[]).map((d) => toRow(d, byId.get(d._id.toString()) ?? 0, defaults));
}

export async function getMoneyAccount(id: string): Promise<MoneyAccountRow | null> {
  await connectToDatabase();
  if (!Types.ObjectId.isValid(id)) return null;
  const doc = (await FinancialAccountModel.findById(id).lean()) as FinancialAccountDoc | null;
  if (!doc) return null;
  const [[totals], defaults] = await Promise.all([ledgerAccountBalances([doc.ledgerAccount]), defaultIds()]);
  return toRow(doc, (totals?.debitPaise ?? 0) - (totals?.creditPaise ?? 0), defaults);
}

const detailFields = (data: MoneyAccountFormData) => ({
  name: data.name,
  bankName: data.type === "cash" ? "" : data.bankName,
  accountHolderName: data.type === "cash" ? "" : data.accountHolderName,
  accountNumber: data.type === "cash" ? "" : data.accountNumber,
  ifsc: data.type === "cash" ? "" : data.ifsc,
  branch: data.type === "cash" ? "" : data.branch,
  upiId: data.type === "cash" ? "" : data.upiId,
  notes: data.notes,
});

/** Creates a bank/cash account; the opening balance is posted against Opening Balance Equity. */
export async function createMoneyAccount(user: SessionUser, data: MoneyAccountFormData) {
  await connectToDatabase();
  if (data.openingDate.getTime() > endOfDayIST(new Date()).getTime()) {
    throw new BadRequestError("The opening date cannot be in the future.", { openingDate: ["Choose today or an earlier date"] });
  }
  const account = await withTransaction(async (session) => {
    const created = await createMoneyAccountInSession(
      session,
      { ...detailFields(data), type: data.type, openingBalancePaise: data.openingBalance, openingDate: data.openingDate },
      user,
    );
    // The first account of a type becomes its default.
    const settings = await AccountsSettingsModel.findOne({ key: "default" }).session(session).lean();
    const field = data.type === "cash" ? "defaultCashAccount" : "defaultBankAccount";
    const current = settings?.accounting?.[field];
    if (!current || !(await FinancialAccountModel.exists({ _id: current, isActive: true }).session(session))) {
      await AccountsSettingsModel.updateOne({ key: "default" }, { $set: { [`accounting.${field}`]: created._id } }, { upsert: true, session });
    }
    await logActivity(
      {
        actor: user,
        action: "banking.account_created",
        entityType: "financial_account",
        entityId: created._id,
        entityLabel: created.name,
        message: `Added ${data.type === "cash" ? "cash" : "bank"} account ${created.name} with opening balance ${formatINR(data.openingBalance)}`,
        sensitive: true,
      },
      session,
    );
    return created;
  });
  return { id: account._id.toString() };
}

/** Updates names and bank details. Type and opening balance never change after creation. */
export async function updateMoneyAccount(user: SessionUser, id: string, data: MoneyAccountFormData) {
  await connectToDatabase();
  const account = await FinancialAccountModel.findById(toObjectId(id, "Account"));
  if (!account) throw new NotFoundError("Account");
  const type = account.type as FinancialAccountType;
  if (type === "bank" && !data.bankName) throw new BadRequestError("Bank name is required.", { bankName: ["Bank name is required"] });
  account.set(detailFields({ ...data, type }));
  await withTransaction(async (session) => {
    await account.save({ session });
    await LedgerAccountModel.updateOne(
      { _id: account.ledgerAccount },
      { $set: { name: type === "cash" ? `Cash — ${account.name}` : `Bank — ${account.name}` } },
      { session },
    );
    await logActivity(
      {
        actor: user,
        action: "banking.account_updated",
        entityType: "financial_account",
        entityId: account._id,
        entityLabel: account.name,
        message: `Updated account details of ${account.name}`,
        sensitive: true,
      },
      session,
    );
  });
  return { id: account._id.toString() };
}

/** Deactivates (only at zero balance and when not a default) or reactivates an account. */
export async function setMoneyAccountActive(user: SessionUser, id: string, active: boolean) {
  await connectToDatabase();
  const account = await FinancialAccountModel.findById(toObjectId(id, "Account"));
  if (!account) throw new NotFoundError("Account");
  if (!active) {
    const [totals] = await ledgerAccountBalances([account.ledgerAccount]);
    const balance = (totals?.debitPaise ?? 0) - (totals?.creditPaise ?? 0);
    if (balance !== 0) {
      throw new ConflictError(`${account.name} still holds ${formatINR(balance)}. Transfer the balance out before deactivating it.`);
    }
    if ((await defaultIds()).has(account._id.toString())) {
      throw new ConflictError("This is a default account. Make another account the default first.");
    }
  }
  account.isActive = active;
  await withTransaction(async (session) => {
    await account.save({ session });
    await LedgerAccountModel.updateOne({ _id: account.ledgerAccount }, { $set: { isActive: active } }, { session });
    await logActivity(
      {
        actor: user,
        action: active ? "banking.account_activated" : "banking.account_deactivated",
        entityType: "financial_account",
        entityId: account._id,
        entityLabel: account.name,
        message: `${active ? "Reactivated" : "Deactivated"} account ${account.name}`,
        sensitive: true,
      },
      session,
    );
  });
  return { id: account._id.toString(), active };
}

// ── Account ledger (transaction history) ─────────────────────────────────

export type AccountLedgerLine = {
  entryId: string;
  lineId: string;
  entryNumber: string;
  date: string;
  narration: string;
  memo: string;
  sourceType: JournalSourceType;
  sourceId: string | null;
  sourceLabel: string;
  debitPaise: number;
  creditPaise: number;
  balancePaise: number;
  reconciled: boolean;
};

/** Where a journal's source record can be viewed. Falls back to the journal entry itself. */
export function journalSourceHref(sourceType: JournalSourceType, sourceId: string | null, entryId: string): string {
  switch (sourceType) {
    case "invoice":
      return sourceId ? `/invoices/${sourceId}` : `/accounts/banking/journals/${entryId}`;
    case "customer_payment":
      return "/payments";
    case "income":
      return "/accounts/income";
    case "expense":
      return "/accounts/expenses";
    case "funding":
      return "/accounts/funding";
    case "loan":
    case "loan_repayment":
      return "/accounts/loans";
    case "payslip":
      return "/accounts/payroll";
    case "salary_advance":
      return "/accounts/advances";
    case "opening_balance":
      return sourceId ? `/accounts/banking/${sourceId}` : `/accounts/banking/journals/${entryId}`;
    default:
      return `/accounts/banking/journals/${entryId}`;
  }
}

type RawLine = {
  _id: Types.ObjectId;
  entryNumber: string;
  date: Date;
  narration: string;
  source?: { type: JournalSourceType; id?: Types.ObjectId | null; label?: string | null };
  line: { _id: Types.ObjectId; debitPaise?: number; creditPaise?: number; memo?: string; reconciledAt?: Date | null };
};

async function linesFor(ledger: Types.ObjectId, match: Record<string, unknown>, extra: Record<string, unknown> = {}, session?: ClientSession) {
  return JournalEntryModel.aggregate<RawLine>([
    { $match: { "lines.account": ledger, ...match } },
    { $unwind: "$lines" },
    { $match: { "lines.account": ledger, ...extra } },
    { $sort: { date: 1, _id: 1 } },
    { $project: { entryNumber: 1, date: 1, narration: 1, source: 1, line: "$lines" } },
  ]).session(session ?? null);
}

/**
 * Every journal line on the account's ledger in a date range with a running
 * balance (opening balance carried in from before the range). Newest first.
 */
export async function moneyAccountLedger(
  accountId: string,
  range: { from: Date; to: Date },
): Promise<{ openingPaise: number; closingPaise: number; inPaise: number; outPaise: number; lines: AccountLedgerLine[] }> {
  await connectToDatabase();
  const account = await FinancialAccountModel.findById(toObjectId(accountId, "Account")).lean();
  if (!account) throw new NotFoundError("Account");
  const ledger = account.ledgerAccount;
  const [[before], raw] = await Promise.all([
    ledgerAccountBalances([ledger], { to: new Date(range.from.getTime() - 1) }),
    linesFor(ledger, { date: { $gte: range.from, $lte: range.to } }),
  ]);
  const openingPaise = (before?.debitPaise ?? 0) - (before?.creditPaise ?? 0);
  let running = openingPaise;
  let inPaise = 0;
  let outPaise = 0;
  const lines = raw.map((r) => {
    const debit = r.line.debitPaise ?? 0;
    const credit = r.line.creditPaise ?? 0;
    running += debit - credit;
    inPaise += debit;
    outPaise += credit;
    return {
      entryId: r._id.toString(),
      lineId: r.line._id.toString(),
      entryNumber: r.entryNumber,
      date: r.date.toISOString(),
      narration: r.narration,
      memo: r.line.memo ?? "",
      sourceType: (r.source?.type ?? "manual") as JournalSourceType,
      sourceId: r.source?.id?.toString() ?? null,
      sourceLabel: r.source?.label ?? "",
      debitPaise: debit,
      creditPaise: credit,
      balancePaise: running,
      reconciled: Boolean(r.line.reconciledAt),
    };
  });
  return { openingPaise, closingPaise: running, inPaise, outPaise, lines: lines.reverse() };
}

// ── Deposits, withdrawals and transfers ──────────────────────────────────

export const BANK_TRANSACTION_SORTS = ["date", "amountPaise", "transactionNumber"] as const;
export type BankTransactionSort = (typeof BANK_TRANSACTION_SORTS)[number];

export type BankTransactionRow = {
  id: string;
  transactionNumber: string;
  type: BankTransactionType;
  accountId: string;
  accountName: string;
  toAccountId: string | null;
  toAccountName: string | null;
  counterAccountName: string | null;
  amountPaise: number;
  date: string;
  method: PaymentMethod | null;
  reference: string;
  description: string;
  status: "posted" | "voided";
  voidReason: string;
  createdByName: string | null;
};

export async function listBankTransactions(
  params: ListParams<BankTransactionSort>,
  filters: { account?: string; type?: BankTransactionType; status?: "posted" | "voided" } = {},
): Promise<Paginated<BankTransactionRow>> {
  await connectToDatabase();
  const query: Record<string, unknown> = {};
  if (filters.account && Types.ObjectId.isValid(filters.account)) {
    const id = new Types.ObjectId(filters.account);
    query.$or = [{ account: id }, { toAccount: id }];
  }
  if (filters.type) query.type = filters.type;
  if (filters.status) query.status = filters.status;
  if (params.q) {
    const re = new RegExp(escapeRegex(params.q), "i");
    const search = { $or: [{ transactionNumber: re }, { description: re }, { reference: re }] };
    if (query.$or) {
      query.$and = [{ $or: query.$or }, search];
      delete query.$or;
    } else Object.assign(query, search);
  }
  const sort: Record<string, 1 | -1> = { [params.sort]: params.dir === "asc" ? 1 : -1, _id: -1 };
  const [docs, total] = await Promise.all([
    BankTransactionModel.find(query).sort(sort).skip(skipFor(params)).limit(params.pageSize).lean(),
    BankTransactionModel.countDocuments(query),
  ]);
  const rows = docs as BankTransactionDoc[];
  const accountIds = [...new Set(rows.flatMap((r) => [r.account, r.toAccount]).filter(Boolean).map(String))];
  const ledgerIds = [...new Set(rows.map((r) => r.counterAccount).filter(Boolean).map(String))];
  const [accounts, ledgers, names] = await Promise.all([
    FinancialAccountModel.find({ _id: { $in: accountIds } }).select("name").lean(),
    LedgerAccountModel.find({ _id: { $in: ledgerIds } }).select("code name").lean(),
    userNames(rows.map((r) => r.createdBy)),
  ]);
  const accountName = new Map(accounts.map((a) => [a._id.toString(), a.name]));
  const ledgerName = new Map(ledgers.map((l) => [l._id.toString(), `${l.code} · ${l.name}`]));
  return paginated(
    rows.map((r) => ({
      id: r._id.toString(),
      transactionNumber: r.transactionNumber,
      type: r.type as BankTransactionType,
      accountId: r.account.toString(),
      accountName: accountName.get(r.account.toString()) ?? "",
      toAccountId: r.toAccount?.toString() ?? null,
      toAccountName: r.toAccount ? (accountName.get(r.toAccount.toString()) ?? null) : null,
      counterAccountName: r.counterAccount ? (ledgerName.get(r.counterAccount.toString()) ?? null) : null,
      amountPaise: r.amountPaise,
      date: r.date.toISOString(),
      method: (r.method as PaymentMethod | undefined) ?? null,
      reference: r.reference ?? "",
      description: r.description,
      status: r.status as "posted" | "voided",
      voidReason: r.voidReason ?? "",
      createdByName: names.get(r.createdBy.toString()) ?? null,
    })),
    total,
    params,
  );
}

const COUNTER_TYPES: Record<Exclude<BankTransactionType, "transfer">, LedgerAccountType[]> = {
  deposit: ["equity", "income", "liability"],
  withdrawal: ["expense", "equity", "liability"],
};

/**
 * Records a deposit, withdrawal or transfer and posts it:
 * deposit Dr account / Cr counter; withdrawal Dr counter / Cr account;
 * transfer Dr receiving account / Cr paying account. Cash cannot go negative.
 */
export async function createBankTransaction(user: SessionUser, data: BankTransactionFormData) {
  await connectToDatabase();
  if (data.date.getTime() > endOfDayIST(new Date()).getTime()) {
    throw new BadRequestError("The transaction date cannot be in the future.", { date: ["Choose today or an earlier date"] });
  }
  const result = await withTransaction(async (session) => {
    const from = await resolveMoneyAccount(session, data.account, data.method, "account");
    let to: ResolvedMoneyAccount | null = null;
    let counterId: Types.ObjectId | null = null;
    let counterLabel = "";
    if (data.type === "transfer") {
      to = await resolveMoneyAccount(session, data.toAccount, null, "toAccount");
      if (to.financialAccountId.equals(from.financialAccountId)) {
        throw new BadRequestError("Choose two different accounts.", { toAccount: ["Choose a different account"] });
      }
    } else {
      const counter = await assertLedgerAccount(data.counterAccount ?? "", COUNTER_TYPES[data.type], session, "counterAccount");
      if (counter.financialAccount) {
        throw new BadRequestError("To move money between bank and cash accounts, record a transfer.", {
          counterAccount: ["Choose a non-bank account, or record a transfer"],
        });
      }
      counterId = counter._id;
      counterLabel = counter.name;
    }
    if (data.type !== "deposit") await assertSufficientBalance(session, from, data.amount, { field: "amount" });

    const [txn] = await BankTransactionModel.create(
      [
        {
          transactionNumber: await nextSimpleNumber("bankTransaction", session),
          type: data.type,
          account: from.financialAccountId,
          toAccount: to?.financialAccountId,
          counterAccount: counterId ?? undefined,
          amountPaise: data.amount,
          date: data.date,
          method: data.method ?? undefined,
          reference: data.reference,
          description: data.description,
          createdBy: user.id,
        },
      ],
      { session },
    );
    const lines =
      data.type === "deposit"
        ? [
            { account: from.ledgerAccountId, debitPaise: data.amount, memo: data.description },
            { account: counterId!, creditPaise: data.amount, memo: data.description },
          ]
        : data.type === "withdrawal"
          ? [
              { account: counterId!, debitPaise: data.amount, memo: data.description },
              { account: from.ledgerAccountId, creditPaise: data.amount, memo: data.description },
            ]
          : [
              { account: to!.ledgerAccountId, debitPaise: data.amount, memo: `From ${from.name}` },
              { account: from.ledgerAccountId, creditPaise: data.amount, memo: `To ${to!.name}` },
            ];
    await postJournal(session, {
      date: data.date,
      narration: `${BANK_TRANSACTION_TYPE_LABELS[data.type]} ${txn.transactionNumber}: ${data.description}`,
      source: { type: "bank_transaction", id: txn._id, event: "posted", label: txn.transactionNumber },
      lines,
      user,
    });
    const message =
      data.type === "transfer"
        ? `Transferred ${formatINR(data.amount)} from ${from.name} to ${to!.name}`
        : data.type === "deposit"
          ? `Deposited ${formatINR(data.amount)} into ${from.name} (${counterLabel})`
          : `Withdrew ${formatINR(data.amount)} from ${from.name} (${counterLabel})`;
    await logActivity(
      {
        actor: user,
        action: `banking.${data.type}`,
        entityType: "bank_transaction",
        entityId: txn._id,
        entityLabel: txn.transactionNumber,
        message,
        sensitive: true,
        meta: { amountPaise: data.amount },
      },
      session,
    );
    return { id: txn._id.toString(), transactionNumber: txn.transactionNumber };
  });
  return result;
}

async function resolvedById(session: ClientSession, id: Types.ObjectId): Promise<ResolvedMoneyAccount> {
  const account = await FinancialAccountModel.findById(id).session(session).lean();
  if (!account) throw new NotFoundError("Account");
  return {
    financialAccountId: account._id,
    ledgerAccountId: account.ledgerAccount,
    name: account.name,
    type: account.type as FinancialAccountType,
  };
}

/** Voids a deposit/withdrawal/transfer with a reversing journal entry. */
export async function voidBankTransaction(user: SessionUser, id: string, reason: string) {
  await connectToDatabase();
  return withTransaction(async (session) => {
    const txn = await BankTransactionModel.findById(toObjectId(id, "Transaction")).session(session);
    if (!txn) throw new NotFoundError("Transaction");
    if (txn.status === "voided") throw new ConflictError("This transaction is already voided.");
    // Undoing money coming in must not leave a cash account negative.
    const receiving = txn.type === "transfer" ? txn.toAccount : txn.type === "deposit" ? txn.account : null;
    if (receiving) await assertSufficientBalance(session, await resolvedById(session, receiving), txn.amountPaise, { field: "reason" });
    txn.status = "voided";
    txn.voidedAt = new Date();
    txn.voidedBy = new Types.ObjectId(user.id);
    txn.voidReason = reason;
    await txn.save({ session });
    await reverseJournal(session, {
      source: { type: "bank_transaction", id: txn._id, event: "posted" },
      date: txn.voidedAt,
      narration: `Voided ${txn.transactionNumber}: ${reason}`,
      user,
    });
    await logActivity(
      {
        actor: user,
        action: "banking.transaction_voided",
        entityType: "bank_transaction",
        entityId: txn._id,
        entityLabel: txn.transactionNumber,
        message: `Voided ${BANK_TRANSACTION_TYPE_LABELS[txn.type as BankTransactionType].toLowerCase()} ${txn.transactionNumber} of ${formatINR(txn.amountPaise)}: ${reason}`,
        sensitive: true,
      },
      session,
    );
    return { id: txn._id.toString() };
  });
}

// ── Reconciliation ───────────────────────────────────────────────────────

export type ReconcileLine = {
  entryId: string;
  lineId: string;
  entryNumber: string;
  date: string;
  narration: string;
  memo: string;
  sourceLabel: string;
  debitPaise: number;
  creditPaise: number;
};

async function reconciledBalance(ledger: Types.ObjectId, session?: ClientSession) {
  const [row] = await JournalEntryModel.aggregate<{ debit: number; credit: number }>([
    { $match: { "lines.account": ledger } },
    { $unwind: "$lines" },
    { $match: { "lines.account": ledger, "lines.reconciledAt": { $type: "date" } } },
    { $group: { _id: null, debit: { $sum: "$lines.debitPaise" }, credit: { $sum: "$lines.creditPaise" } } },
  ]).session(session ?? null);
  return (row?.debit ?? 0) - (row?.credit ?? 0);
}

/** Lines not yet matched to a bank statement, up to the statement date, plus the already-cleared balance. */
export async function reconciliationData(accountId: string, statementDate: Date) {
  await connectToDatabase();
  const account = await FinancialAccountModel.findById(toObjectId(accountId, "Account")).lean();
  if (!account) throw new NotFoundError("Account");
  const [raw, cleared] = await Promise.all([
    linesFor(account.ledgerAccount, { date: { $lte: endOfDayIST(statementDate) } }, { "lines.reconciledAt": { $not: { $type: "date" } } }),
    reconciledBalance(account.ledgerAccount),
  ]);
  return {
    clearedBalancePaise: cleared,
    lines: raw.map(
      (r): ReconcileLine => ({
        entryId: r._id.toString(),
        lineId: r.line._id.toString(),
        entryNumber: r.entryNumber,
        date: r.date.toISOString(),
        narration: r.narration,
        memo: r.line.memo ?? "",
        sourceLabel: r.source?.label ?? "",
        debitPaise: r.line.debitPaise ?? 0,
        creditPaise: r.line.creditPaise ?? 0,
      }),
    ),
  };
}

/**
 * Marks the ticked lines as cleared. Allowed only when the already-cleared
 * balance plus the ticked lines equals the bank statement balance exactly.
 */
export async function finishReconciliation(user: SessionUser, accountId: string, data: ReconcileData) {
  await connectToDatabase();
  const statementEnd = endOfDayIST(data.statementDate);
  return withTransaction(async (session) => {
    const account = await FinancialAccountModel.findById(toObjectId(accountId, "Account")).session(session);
    if (!account) throw new NotFoundError("Account");
    const ledger = account.ledgerAccount;

    const byEntry = new Map<string, Set<string>>();
    for (const { entry, line } of data.lines) {
      const set = byEntry.get(entry) ?? new Set<string>();
      set.add(line);
      byEntry.set(entry, set);
    }
    let selected = 0;
    for (const [entryId, lineIds] of byEntry) {
      const entry = await JournalEntryModel.findById(entryId).session(session).lean();
      if (!entry || entry.date.getTime() > statementEnd.getTime()) {
        throw new BadRequestError("A selected transaction is not on this statement. Reload and try again.");
      }
      for (const lineId of lineIds) {
        const line = entry.lines.find((l) => l._id.toString() === lineId);
        if (!line || !line.account.equals(ledger) || line.reconciledAt) {
          throw new BadRequestError("A selected transaction was already reconciled or does not belong to this account. Reload and try again.");
        }
        selected += (line.debitPaise ?? 0) - (line.creditPaise ?? 0);
      }
    }
    const cleared = (await reconciledBalance(ledger, session)) + selected;
    if (cleared !== data.statementBalance) {
      throw new BadRequestError(
        `The cleared balance ${formatINR(cleared)} does not match the statement balance ${formatINR(data.statementBalance)} (difference ${formatINR(data.statementBalance - cleared)}).`,
        { statementBalance: ["Tick the transactions that appear on the statement until the difference is zero"] },
      );
    }
    const now = new Date();
    for (const [entryId, lineIds] of byEntry) {
      await JournalEntryModel.updateOne(
        { _id: new Types.ObjectId(entryId) },
        { $set: { "lines.$[l].reconciledAt": now, "lines.$[l].reconciledBy": new Types.ObjectId(user.id) } },
        { arrayFilters: [{ "l._id": { $in: [...lineIds].map((id) => new Types.ObjectId(id)) }, "l.account": ledger }], session },
      );
    }
    account.lastReconciledAt = now;
    account.lastReconciledStatementDate = data.statementDate;
    account.lastReconciledBalancePaise = data.statementBalance;
    await account.save({ session });
    await logActivity(
      {
        actor: user,
        action: "banking.reconciled",
        entityType: "financial_account",
        entityId: account._id,
        entityLabel: account.name,
        message: `Reconciled ${account.name} to the statement balance ${formatINR(data.statementBalance)} (${data.lines.length} transaction${data.lines.length === 1 ? "" : "s"} cleared)`,
        sensitive: true,
      },
      session,
    );
    return { cleared: data.lines.length };
  });
}
