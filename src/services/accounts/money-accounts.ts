import "server-only";
import { Types, type ClientSession } from "mongoose";
import { BANK_CODE_BASE, CASH_CODE_BASE, signedBalance } from "@/lib/accounting/chart";
import type { FinancialAccountType, LedgerAccountType, PaymentMethod } from "@/lib/constants";
import { BadRequestError } from "@/lib/errors";
import { connectToDatabase } from "@/lib/mongodb";
import { formatINR } from "@/lib/utils/money";
import { AccountsSettingsModel } from "@/models/accounts-settings";
import { FinancialAccountModel } from "@/models/financial-account";
import { JournalEntryModel } from "@/models/journal-entry";
import { LedgerAccountModel } from "@/models/ledger-account";
import type { Option, SessionUser } from "@/types";
import { nextSequence } from "../numbering.service";
import { postJournal, systemAccountId } from "./ledger.service";

/**
 * Bank and cash accounts ("money accounts"). Each has its own asset ledger
 * account; its balance is the sum of journal lines on that ledger account.
 */

export type NewMoneyAccount = {
  name: string;
  type: FinancialAccountType;
  bankName?: string;
  accountHolderName?: string;
  accountNumber?: string;
  ifsc?: string;
  branch?: string;
  upiId?: string;
  openingBalancePaise: number;
  openingDate: Date;
  notes?: string;
};

/**
 * Creates a bank/cash account with its ledger account and, when there is
 * an opening balance, the opening journal (Dr account, Cr Opening Balance
 * Equity). Must run inside a transaction.
 */
export async function createMoneyAccountInSession(
  session: ClientSession,
  data: NewMoneyAccount,
  user: Pick<SessionUser, "id"> | null,
) {
  const id = new Types.ObjectId();
  const seq = await nextSequence(`ledger-code:${data.type}`, session);
  const base = data.type === "cash" ? CASH_CODE_BASE : BANK_CODE_BASE;
  // Skip codes that are already taken (e.g. created manually in the chart of accounts).
  let code = String(base + seq);
  for (let n = seq; await LedgerAccountModel.exists({ code }).session(session); n++) code = String(base + n + 1);

  const [ledger] = await LedgerAccountModel.create(
    [
      {
        code,
        name: data.type === "cash" ? `Cash — ${data.name}` : `Bank — ${data.name}`,
        type: "asset",
        isSystem: true,
        isActive: true,
        financialAccount: id,
        description: data.type === "cash" ? "Cash account" : [data.bankName, data.accountNumber].filter(Boolean).join(" · "),
      },
    ],
    { session },
  );
  const [account] = await FinancialAccountModel.create(
    [
      {
        _id: id,
        name: data.name,
        type: data.type,
        bankName: data.bankName,
        accountHolderName: data.accountHolderName,
        accountNumber: data.accountNumber,
        ifsc: data.ifsc,
        branch: data.branch,
        upiId: data.upiId,
        openingBalancePaise: data.openingBalancePaise,
        openingDate: data.openingDate,
        ledgerAccount: ledger._id,
        notes: data.notes,
        createdBy: user?.id,
      },
    ],
    { session },
  );
  if (data.openingBalancePaise > 0) {
    await postJournal(session, {
      date: data.openingDate,
      narration: `Opening balance of ${data.name}`,
      source: { type: "opening_balance", id: account._id, event: "opening", label: data.name },
      lines: [
        { account: ledger._id, debitPaise: data.openingBalancePaise },
        { account: await systemAccountId("opening_balance_equity", session), creditPaise: data.openingBalancePaise },
      ],
      user,
    });
  }
  return account;
}

/**
 * Makes sure there is a default bank and a default cash account (creating
 * "Primary Bank Account" / "Cash in Hand" with zero opening balance when the
 * business has none yet) and returns their ids.
 */
export async function ensureDefaultMoneyAccounts(session: ClientSession) {
  const settings = await AccountsSettingsModel.findOne({ key: "default" }).session(session).lean();
  const result: Record<FinancialAccountType, Types.ObjectId | null> = {
    bank: settings?.accounting?.defaultBankAccount ?? null,
    cash: settings?.accounting?.defaultCashAccount ?? null,
  };
  for (const type of ["bank", "cash"] as const) {
    if (result[type] && (await FinancialAccountModel.exists({ _id: result[type], isActive: true }).session(session))) continue;
    const existing = await FinancialAccountModel.findOne({ type, isActive: true }).sort({ createdAt: 1 }).session(session).lean();
    const account =
      existing ??
      (await createMoneyAccountInSession(
        session,
        {
          name: type === "bank" ? "Primary Bank Account" : "Cash in Hand",
          type,
          openingBalancePaise: 0,
          openingDate: new Date(Date.UTC(2000, 0, 1)),
        },
        null,
      ));
    result[type] = account._id;
    await AccountsSettingsModel.updateOne(
      { key: "default" },
      { $set: { [`accounting.${type === "bank" ? "defaultBankAccount" : "defaultCashAccount"}`]: account._id } },
      { upsert: true, session },
    );
  }
  return { bankId: result.bank!, cashId: result.cash! };
}

export type ResolvedMoneyAccount = {
  financialAccountId: Types.ObjectId;
  ledgerAccountId: Types.ObjectId;
  name: string;
  type: FinancialAccountType;
};

/**
 * The bank/cash account a receipt or payment goes through: the one chosen,
 * or the default cash account for cash and the default bank account for
 * everything else.
 */
export async function resolveMoneyAccount(
  session: ClientSession,
  accountId: string | Types.ObjectId | null | undefined,
  method: PaymentMethod | null | undefined,
  field = "account",
): Promise<ResolvedMoneyAccount> {
  let id: Types.ObjectId;
  if (accountId) {
    if (!Types.ObjectId.isValid(String(accountId))) {
      throw new BadRequestError("Choose a bank or cash account.", { [field]: ["Choose a bank or cash account"] });
    }
    id = new Types.ObjectId(String(accountId));
  } else {
    const defaults = await ensureDefaultMoneyAccounts(session);
    id = method === "cash" ? defaults.cashId : defaults.bankId;
  }
  const account = await FinancialAccountModel.findById(id).session(session).lean();
  if (!account || !account.isActive) {
    throw new BadRequestError("The selected bank/cash account is not available.", { [field]: ["Choose an active bank or cash account"] });
  }
  return {
    financialAccountId: account._id,
    ledgerAccountId: account.ledgerAccount,
    name: account.name,
    type: account.type as FinancialAccountType,
  };
}

/**
 * Throws a field error when paying `amountPaise` out of the account would
 * take it below zero. Cash can never go negative. Bank accounts may go
 * overdrawn (overdraft facility) unless `allowOverdraft: false` is passed.
 */
export async function assertSufficientBalance(
  session: ClientSession,
  account: ResolvedMoneyAccount,
  amountPaise: number,
  options: { field?: string; allowOverdraft?: boolean } = {},
) {
  if (account.type === "bank" && options.allowOverdraft !== false) return;
  const [balance] = await ledgerAccountBalances([account.ledgerAccountId], {}, session);
  const available = balance ? balance.debitPaise - balance.creditPaise : 0;
  if (available < amountPaise) {
    throw new BadRequestError(`${account.name} has only ${formatINR(available)} available.`, {
      [options.field ?? "account"]: [`Available balance is ${formatINR(available)}`],
    });
  }
}

// ── Balances ─────────────────────────────────────────────────────────────

export type LedgerTotals = { accountId: string; debitPaise: number; creditPaise: number };

/**
 * Debit/credit totals per ledger account, optionally limited to a date
 * range (inclusive). Omit `accountIds` for every account.
 */
export async function ledgerAccountBalances(
  accountIds: (Types.ObjectId | string)[] | null,
  range: { from?: Date; to?: Date } = {},
  session?: ClientSession,
): Promise<LedgerTotals[]> {
  await connectToDatabase();
  const ids = accountIds?.map((id) => new Types.ObjectId(String(id)));
  const dateMatch =
    range.from || range.to
      ? { date: { ...(range.from ? { $gte: range.from } : {}), ...(range.to ? { $lte: range.to } : {}) } }
      : {};
  const rows = await JournalEntryModel.aggregate<{ _id: Types.ObjectId; debit: number; credit: number }>([
    { $match: { ...dateMatch, ...(ids ? { "lines.account": { $in: ids } } : {}) } },
    { $unwind: "$lines" },
    ...(ids ? [{ $match: { "lines.account": { $in: ids } } }] : []),
    { $group: { _id: "$lines.account", debit: { $sum: "$lines.debitPaise" }, credit: { $sum: "$lines.creditPaise" } } },
  ]).session(session ?? null);
  return rows.map((r) => ({ accountId: r._id.toString(), debitPaise: r.debit, creditPaise: r.credit }));
}

export type MoneyAccountBalance = {
  id: string;
  name: string;
  type: FinancialAccountType;
  bankName: string;
  accountNumberMasked: string;
  ledgerAccountId: string;
  isActive: boolean;
  balancePaise: number;
};

export function maskAccountNumber(value: string | null | undefined) {
  if (!value) return "";
  const digits = value.replace(/\s/g, "");
  return digits.length <= 4 ? digits : `••••${digits.slice(-4)}`;
}

/** Current (or as-of) balance of every bank and cash account. */
export async function moneyAccountBalances(options: { asOf?: Date; includeInactive?: boolean } = {}): Promise<MoneyAccountBalance[]> {
  await connectToDatabase();
  const accounts = await FinancialAccountModel.find(options.includeInactive ? {} : { isActive: true })
    .sort({ type: 1, name: 1 })
    .lean();
  if (accounts.length === 0) return [];
  const totals = await ledgerAccountBalances(
    accounts.map((a) => a.ledgerAccount),
    options.asOf ? { to: options.asOf } : {},
  );
  const byLedger = new Map(totals.map((t) => [t.accountId, t]));
  return accounts.map((a) => {
    const t = byLedger.get(a.ledgerAccount.toString());
    return {
      id: a._id.toString(),
      name: a.name,
      type: a.type as FinancialAccountType,
      bankName: a.bankName ?? "",
      accountNumberMasked: maskAccountNumber(a.accountNumber),
      ledgerAccountId: a.ledgerAccount.toString(),
      isActive: Boolean(a.isActive),
      balancePaise: signedBalance("asset" as LedgerAccountType, t?.debitPaise ?? 0, t?.creditPaise ?? 0),
    };
  });
}

/** Options for "paid from / received into" pickers. */
export async function moneyAccountOptions(): Promise<Option[]> {
  const balances = await moneyAccountBalances();
  return balances.map((a) => ({
    value: a.id,
    label: a.name,
    description: [a.type === "cash" ? "Cash" : a.bankName || "Bank", a.accountNumberMasked, `Balance ${formatINR(a.balancePaise)}`]
      .filter(Boolean)
      .join(" · "),
  }));
}
