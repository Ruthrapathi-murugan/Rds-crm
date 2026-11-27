import "server-only";
import { Types } from "mongoose";
import { signedBalance } from "@/lib/accounting/chart";
import { reverseLines } from "@/lib/accounting/journal-rules";
import { JOURNAL_SOURCE_TYPES, type JournalSourceType, type LedgerAccountType } from "@/lib/constants";
import { BadRequestError, ConflictError, isDuplicateKeyError, NotFoundError } from "@/lib/errors";
import { escapeRegex, paginated, skipFor } from "@/lib/list-params";
import { connectToDatabase, withTransaction } from "@/lib/mongodb";
import { endOfDayIST } from "@/lib/utils/date";
import { formatINR } from "@/lib/utils/money";
import type { LedgerAccountFormData, ManualJournalData } from "@/lib/validations/journal";
import { JournalEntryModel, type JournalEntryDoc } from "@/models/journal-entry";
import { LedgerAccountModel, type LedgerAccountDoc } from "@/models/ledger-account";
import type { ListParams, Option, Paginated, SessionUser } from "@/types";
import { logActivity } from "../activity.service";
import { userNames } from "../lookup.service";
import { toObjectId } from "../scope";
import { assertLedgerAccount, ensureChartOfAccounts, postJournal } from "./ledger.service";
import { ledgerAccountBalances } from "./money-accounts";

// ── Chart of accounts ────────────────────────────────────────────────────

export type LedgerAccountRow = {
  id: string;
  code: string;
  name: string;
  type: LedgerAccountType;
  key: string | null;
  isSystem: boolean;
  isActive: boolean;
  description: string;
  isMoneyAccount: boolean;
  financialAccountId: string | null;
  debitPaise: number;
  creditPaise: number;
  /** In the account's normal direction (debit for assets/expenses, credit otherwise). */
  balancePaise: number;
};

export async function listLedgerAccounts(): Promise<LedgerAccountRow[]> {
  await connectToDatabase();
  await ensureChartOfAccounts();
  const [docs, totals] = await Promise.all([LedgerAccountModel.find().sort({ code: 1 }).lean(), ledgerAccountBalances(null)]);
  const byId = new Map(totals.map((t) => [t.accountId, t]));
  return (docs as LedgerAccountDoc[]).map((d) => {
    const t = byId.get(d._id.toString());
    const type = d.type as LedgerAccountType;
    return {
      id: d._id.toString(),
      code: d.code,
      name: d.name,
      type,
      key: d.key ?? null,
      isSystem: Boolean(d.isSystem),
      isActive: Boolean(d.isActive),
      description: d.description ?? "",
      isMoneyAccount: Boolean(d.financialAccount),
      financialAccountId: d.financialAccount?.toString() ?? null,
      debitPaise: t?.debitPaise ?? 0,
      creditPaise: t?.creditPaise ?? 0,
      balancePaise: signedBalance(type, t?.debitPaise ?? 0, t?.creditPaise ?? 0),
    };
  });
}

/** Active ledger accounts for pickers, optionally limited by type and excluding bank/cash ledgers. */
export async function ledgerAccountOptions(options: { types?: LedgerAccountType[]; excludeMoney?: boolean } = {}): Promise<Option[]> {
  await connectToDatabase();
  await ensureChartOfAccounts();
  const query: Record<string, unknown> = { isActive: true };
  if (options.types?.length) query.type = { $in: options.types };
  if (options.excludeMoney) query.financialAccount = { $exists: false };
  const docs = await LedgerAccountModel.find(query).select("code name type").sort({ code: 1 }).lean();
  return docs.map((d) => ({ value: d._id.toString(), label: `${d.code} · ${d.name}`, description: String(d.type) }));
}

export async function createLedgerAccount(user: SessionUser, data: LedgerAccountFormData) {
  await connectToDatabase();
  try {
    const account = await LedgerAccountModel.create({
      code: data.code,
      name: data.name,
      type: data.type,
      description: data.description,
      isSystem: false,
      isActive: true,
    });
    await logActivity({
      actor: user,
      action: "journal.account_created",
      entityType: "journal",
      entityId: account._id,
      entityLabel: `${account.code} ${account.name}`,
      message: `Added ledger account ${account.code} · ${account.name} (${data.type})`,
      sensitive: true,
    });
    return { id: account._id.toString() };
  } catch (error) {
    if (isDuplicateKeyError(error)) throw new ConflictError(`Account code ${data.code} is already in use.`);
    throw error;
  }
}

/** Renames a custom account. System accounts (and bank/cash ledgers) are managed by the application. */
export async function updateLedgerAccount(user: SessionUser, id: string, data: LedgerAccountFormData) {
  await connectToDatabase();
  const account = await LedgerAccountModel.findById(toObjectId(id, "Ledger account"));
  if (!account) throw new NotFoundError("Ledger account");
  if (account.isSystem) throw new ConflictError("System accounts cannot be changed.");
  if (account.type !== data.type) {
    const [t] = await ledgerAccountBalances([account._id]);
    if (t && (t.debitPaise > 0 || t.creditPaise > 0)) {
      throw new ConflictError("An account that already has entries cannot change type.");
    }
  }
  account.set({ code: data.code, name: data.name, type: data.type, description: data.description });
  try {
    await account.save();
  } catch (error) {
    if (isDuplicateKeyError(error)) throw new ConflictError(`Account code ${data.code} is already in use.`);
    throw error;
  }
  await logActivity({
    actor: user,
    action: "journal.account_updated",
    entityType: "journal",
    entityId: account._id,
    entityLabel: `${account.code} ${account.name}`,
    message: `Updated ledger account ${account.code} · ${account.name}`,
    sensitive: true,
  });
  return { id: account._id.toString() };
}

export async function setLedgerAccountActive(user: SessionUser, id: string, active: boolean) {
  await connectToDatabase();
  const account = await LedgerAccountModel.findById(toObjectId(id, "Ledger account"));
  if (!account) throw new NotFoundError("Ledger account");
  if (account.isSystem) throw new ConflictError("System accounts cannot be deactivated.");
  if (!active) {
    const [t] = await ledgerAccountBalances([account._id]);
    const balance = (t?.debitPaise ?? 0) - (t?.creditPaise ?? 0);
    if (balance !== 0) throw new ConflictError(`This account has a balance of ${formatINR(Math.abs(balance))}. Clear it with a journal first.`);
  }
  account.isActive = active;
  await account.save();
  await logActivity({
    actor: user,
    action: active ? "journal.account_activated" : "journal.account_deactivated",
    entityType: "journal",
    entityId: account._id,
    entityLabel: `${account.code} ${account.name}`,
    message: `${active ? "Reactivated" : "Deactivated"} ledger account ${account.code} · ${account.name}`,
    sensitive: true,
  });
  return { id: account._id.toString(), active };
}

// ── Journal entries ──────────────────────────────────────────────────────

export const JOURNAL_SORTS = ["date", "entryNumber", "totalPaise"] as const;
export type JournalSort = (typeof JOURNAL_SORTS)[number];

export type JournalRow = {
  id: string;
  entryNumber: string;
  date: string;
  narration: string;
  sourceType: JournalSourceType;
  sourceLabel: string;
  totalPaise: number;
  reversed: boolean;
  isReversal: boolean;
};

export type JournalDetail = JournalRow & {
  sourceId: string | null;
  sourceEvent: string;
  lines: { id: string; accountId: string; accountCode: string; accountName: string; debitPaise: number; creditPaise: number; memo: string; reconciled: boolean }[];
  createdByName: string | null;
  createdAt: string;
  reversedBy: { id: string; entryNumber: string } | null;
  reversalOf: { id: string; entryNumber: string } | null;
  canReverse: boolean;
};

function toJournalRow(d: JournalEntryDoc): JournalRow {
  return {
    id: d._id.toString(),
    entryNumber: d.entryNumber,
    date: d.date.toISOString(),
    narration: d.narration,
    sourceType: (d.source?.type ?? "manual") as JournalSourceType,
    sourceLabel: d.source?.label ?? "",
    totalPaise: d.totalPaise,
    reversed: Boolean(d.reversedBy),
    isReversal: Boolean(d.reversalOf) || Boolean(d.source?.event?.endsWith("reversal")),
  };
}

export async function listJournals(
  params: ListParams<JournalSort>,
  filters: { sourceType?: JournalSourceType; from?: Date; to?: Date; account?: string } = {},
): Promise<Paginated<JournalRow>> {
  await connectToDatabase();
  const query: Record<string, unknown> = {};
  if (filters.sourceType && (JOURNAL_SOURCE_TYPES as readonly string[]).includes(filters.sourceType)) query["source.type"] = filters.sourceType;
  if (filters.from || filters.to) query.date = { ...(filters.from ? { $gte: filters.from } : {}), ...(filters.to ? { $lte: filters.to } : {}) };
  if (filters.account && Types.ObjectId.isValid(filters.account)) query["lines.account"] = new Types.ObjectId(filters.account);
  if (params.q) {
    const re = new RegExp(escapeRegex(params.q), "i");
    query.$or = [{ entryNumber: re }, { narration: re }, { "source.label": re }];
  }
  const sort: Record<string, 1 | -1> = { [params.sort]: params.dir === "asc" ? 1 : -1, _id: -1 };
  const [docs, total] = await Promise.all([
    JournalEntryModel.find(query).sort(sort).skip(skipFor(params)).limit(params.pageSize).lean(),
    JournalEntryModel.countDocuments(query),
  ]);
  return paginated((docs as JournalEntryDoc[]).map(toJournalRow), total, params);
}

export async function getJournal(id: string): Promise<JournalDetail | null> {
  await connectToDatabase();
  if (!Types.ObjectId.isValid(id)) return null;
  const doc = (await JournalEntryModel.findById(id).lean()) as JournalEntryDoc | null;
  if (!doc) return null;
  const linked = [doc.reversedBy, doc.reversalOf].filter(Boolean);
  const [accounts, names, related] = await Promise.all([
    LedgerAccountModel.find({ _id: { $in: doc.lines.map((l) => l.account) } }).select("code name").lean(),
    userNames([doc.createdBy]),
    JournalEntryModel.find({ _id: { $in: linked } }).select("entryNumber").lean(),
  ]);
  const accountById = new Map(accounts.map((a) => [a._id.toString(), a]));
  const numberOf = new Map(related.map((r) => [r._id.toString(), r.entryNumber]));
  const row = toJournalRow(doc);
  const ref = (value: Types.ObjectId | null | undefined) =>
    value ? { id: value.toString(), entryNumber: numberOf.get(value.toString()) ?? "" } : null;
  return {
    ...row,
    sourceId: doc.source?.id?.toString() ?? null,
    sourceEvent: doc.source?.event ?? "",
    lines: doc.lines.map((l) => {
      const account = accountById.get(l.account.toString());
      return {
        id: l._id.toString(),
        accountId: l.account.toString(),
        accountCode: account?.code ?? "",
        accountName: account?.name ?? "Unknown account",
        debitPaise: l.debitPaise ?? 0,
        creditPaise: l.creditPaise ?? 0,
        memo: l.memo ?? "",
        reconciled: Boolean(l.reconciledAt),
      };
    }),
    createdByName: doc.createdBy ? (names.get(doc.createdBy.toString()) ?? null) : null,
    createdAt: doc.createdAt.toISOString(),
    reversedBy: ref(doc.reversedBy),
    reversalOf: ref(doc.reversalOf),
    canReverse: row.sourceType === "manual" && !row.reversed && !row.isReversal,
  };
}

/** Posts a balanced manual journal entry (adjustments, depreciation, corrections). */
export async function createManualJournal(user: SessionUser, data: ManualJournalData) {
  await connectToDatabase();
  if (data.date.getTime() > endOfDayIST(new Date()).getTime()) {
    throw new BadRequestError("A journal entry cannot be dated in the future.", { date: ["Choose today or an earlier date"] });
  }
  return withTransaction(async (session) => {
    for (const [i, line] of data.lines.entries()) {
      await assertLedgerAccount(line.account, null, session, `lines.${i}.account`);
    }
    const posted = await postJournal(session, {
      date: data.date,
      narration: data.narration,
      source: { type: "manual", event: "posted" },
      lines: data.lines.map((l) => ({ account: l.account, debitPaise: l.debit, creditPaise: l.credit, memo: l.memo })),
      user,
    });
    await logActivity(
      {
        actor: user,
        action: "journal.manual_posted",
        entityType: "journal",
        entityId: posted.id,
        entityLabel: posted.entryNumber,
        message: `Posted manual journal ${posted.entryNumber} for ${formatINR(posted.totalPaise)}: ${data.narration}`,
        sensitive: true,
      },
      session,
    );
    return posted;
  });
}

/** Reverses a manual journal with a mirror entry. Automatic entries are reversed from their own module. */
export async function reverseManualJournal(user: SessionUser, id: string, reason: string) {
  await connectToDatabase();
  return withTransaction(async (session) => {
    const original = await JournalEntryModel.findById(toObjectId(id, "Journal entry")).session(session);
    if (!original) throw new NotFoundError("Journal entry");
    if (original.source?.type !== "manual") {
      throw new ConflictError("Automatic entries are reversed by cancelling or voiding the record that created them.");
    }
    if (original.reversedBy) throw new ConflictError("This entry has already been reversed.");
    if (original.reversalOf || original.source?.event === "reversal") throw new ConflictError("A reversal cannot itself be reversed.");
    const reversal = await postJournal(session, {
      date: new Date(),
      narration: `Reversal of ${original.entryNumber}: ${reason}`,
      source: { type: "manual", id: original._id, event: "reversal", label: original.entryNumber },
      lines: reverseLines(
        original.lines.map((l) => ({ account: l.account, debitPaise: l.debitPaise ?? 0, creditPaise: l.creditPaise ?? 0, memo: l.memo ?? "" })),
      ),
      user,
    });
    await JournalEntryModel.updateOne({ _id: original._id }, { $set: { reversedBy: new Types.ObjectId(reversal.id) } }, { session });
    await JournalEntryModel.updateOne({ _id: new Types.ObjectId(reversal.id) }, { $set: { reversalOf: original._id } }, { session });
    await logActivity(
      {
        actor: user,
        action: "journal.manual_reversed",
        entityType: "journal",
        entityId: original._id,
        entityLabel: original.entryNumber,
        message: `Reversed manual journal ${original.entryNumber} with ${reversal.entryNumber}: ${reason}`,
        sensitive: true,
      },
      session,
    );
    return reversal;
  });
}
