import "server-only";
import { Types, type ClientSession } from "mongoose";
import { SYSTEM_ACCOUNTS } from "@/lib/accounting/chart";
import { JournalRuleError, normalizeJournalLines, reverseLines, type RawJournalLine } from "@/lib/accounting/journal-rules";
import type { JournalSourceType, LedgerAccountType } from "@/lib/constants";
import { BadRequestError, ConflictError, isDuplicateKeyError, NotFoundError } from "@/lib/errors";
import { JournalEntryModel } from "@/models/journal-entry";
import { LedgerAccountModel } from "@/models/ledger-account";
import type { SessionUser } from "@/types";
import { nextSimpleNumber } from "../numbering.service";

/**
 * The double-entry posting engine. Every module that moves money calls
 * `postJournal` inside the same MongoDB transaction as its own write, so a
 * record and its accounting entry are committed (or rolled back) together.
 *
 * Rules:
 * - Debits always equal credits (validated here, not by callers).
 * - Entries are never edited or deleted; `reverseJournal` posts a mirror entry.
 * - `source` (type, id, event) is unique, so the same business event can
 *   never be posted twice — even by two concurrent requests.
 */

type Id = Types.ObjectId | string;

export type JournalSource = {
  type: JournalSourceType;
  /** The record that caused the entry. Required for every automatic posting. */
  id?: Id | null;
  /** e.g. "issued", "received", "paid", "approved", "repayment:<id>". */
  event: string;
  /** Human-readable reference shown in ledgers (invoice number, employee name, …). */
  label?: string;
};

export type PostJournalInput = {
  date: Date;
  narration: string;
  source: JournalSource;
  lines: RawJournalLine<Id>[];
  user?: Pick<SessionUser, "id"> | null;
};

export type PostedJournal = { id: string; entryNumber: string; totalPaise: number };

/**
 * Ensures every system account in the chart exists. Idempotent; called by
 * db:setup and lazily the first time a system account is needed.
 */
export async function ensureChartOfAccounts(session?: ClientSession) {
  const existing = await LedgerAccountModel.find({ key: { $in: SYSTEM_ACCOUNTS.map((a) => a.key) } })
    .select("key")
    .session(session ?? null)
    .lean();
  const have = new Set(existing.map((a) => a.key));
  const missing = SYSTEM_ACCOUNTS.filter((a) => !have.has(a.key));
  for (const def of missing) {
    await LedgerAccountModel.updateOne(
      { key: def.key },
      {
        $setOnInsert: {
          key: def.key,
          code: def.code,
          name: def.name,
          type: def.type,
          description: def.description ?? "",
          isSystem: true,
          isActive: true,
        },
      },
      { upsert: true, session },
    );
  }
  return { created: missing.length };
}

/** Looks up a system ledger account by key (creating the chart if needed). */
export async function systemAccount(key: string, session?: ClientSession) {
  let account = await LedgerAccountModel.findOne({ key }).session(session ?? null).lean();
  if (!account) {
    if (!SYSTEM_ACCOUNTS.some((a) => a.key === key)) throw new Error(`Unknown system ledger account "${key}"`);
    await ensureChartOfAccounts(session);
    account = await LedgerAccountModel.findOne({ key }).session(session ?? null).lean();
  }
  if (!account) throw new Error(`System ledger account "${key}" could not be created`);
  return account;
}

export async function systemAccountId(key: string, session?: ClientSession): Promise<Types.ObjectId> {
  return (await systemAccount(key, session))._id;
}

/**
 * Resolves several system account ids: `{ ar: "accounts_receivable", … }` → ids.
 * Sequential on purpose: MongoDB does not allow concurrent operations on one transaction session.
 */
export async function systemAccountIds<T extends Record<string, string>>(
  keys: T,
  session?: ClientSession,
): Promise<{ [K in keyof T]: Types.ObjectId }> {
  const result: Record<string, Types.ObjectId> = {};
  for (const [alias, key] of Object.entries(keys)) result[alias] = await systemAccountId(key, session);
  return result as { [K in keyof T]: Types.ObjectId };
}

const sourceFilter = (source: { type: JournalSourceType; id: Id; event: string }) => ({
  "source.type": source.type,
  "source.id": new Types.ObjectId(String(source.id)),
  "source.event": source.event,
});

/** True when this exact business event already has a journal entry. */
export async function isPosted(source: { type: JournalSourceType; id: Id; event: string }, session?: ClientSession) {
  return Boolean(await JournalEntryModel.exists(sourceFilter(source)).session(session ?? null));
}

/** Posts a balanced journal entry. Throws ConflictError if the event was already posted. */
export async function postJournal(session: ClientSession, input: PostJournalInput): Promise<PostedJournal> {
  let normalized: ReturnType<typeof normalizeJournalLines<Id>>;
  try {
    normalized = normalizeJournalLines(input.lines);
  } catch (error) {
    if (error instanceof JournalRuleError) throw new BadRequestError(error.message);
    throw error;
  }
  const accountIds = [...new Set(normalized.lines.map((l) => String(l.account)))];
  const found = await LedgerAccountModel.countDocuments({ _id: { $in: accountIds } }).session(session);
  if (found !== accountIds.length) throw new BadRequestError("A journal line refers to an account that does not exist.");

  if (input.source.id && (await isPosted({ ...input.source, id: input.source.id }, session))) {
    throw new ConflictError("This transaction has already been posted to the ledger.");
  }
  try {
    const [entry] = await JournalEntryModel.create(
      [
        {
          entryNumber: await nextSimpleNumber("journal", session),
          date: input.date,
          narration: input.narration.slice(0, 500),
          source: {
            type: input.source.type,
            id: input.source.id ? new Types.ObjectId(String(input.source.id)) : undefined,
            event: input.source.event,
            label: input.source.label?.slice(0, 200),
          },
          lines: normalized.lines.map((l) => ({
            account: new Types.ObjectId(String(l.account)),
            debitPaise: l.debitPaise,
            creditPaise: l.creditPaise,
            memo: l.memo.slice(0, 300),
          })),
          totalPaise: normalized.totalPaise,
          createdBy: input.user?.id,
        },
      ],
      { session },
    );
    return { id: entry._id.toString(), entryNumber: entry.entryNumber, totalPaise: normalized.totalPaise };
  } catch (error) {
    if (isDuplicateKeyError(error)) throw new ConflictError("This transaction has already been posted to the ledger.");
    throw error;
  }
}

/**
 * Reverses the entry posted for `source` with a mirror-image entry whose
 * event is "<event>:reversal". Returns null when nothing was posted (for
 * example a record created before the ledger existed).
 */
export async function reverseJournal(
  session: ClientSession,
  input: {
    source: { type: JournalSourceType; id: Id; event: string };
    date: Date;
    narration: string;
    user?: Pick<SessionUser, "id"> | null;
  },
): Promise<PostedJournal | null> {
  const original = await JournalEntryModel.findOne(sourceFilter(input.source)).session(session);
  if (!original) return null;
  if (original.reversedBy) throw new ConflictError("This ledger entry has already been reversed.");
  const reversal = await postJournal(session, {
    date: input.date,
    narration: input.narration,
    source: { type: input.source.type, id: input.source.id, event: `${input.source.event}:reversal`, label: original.source?.label ?? undefined },
    lines: reverseLines(
      original.lines.map((l) => ({ account: l.account, debitPaise: l.debitPaise ?? 0, creditPaise: l.creditPaise ?? 0, memo: l.memo ?? "" })),
    ),
    user: input.user,
  });
  await JournalEntryModel.updateOne(
    { _id: original._id },
    { $set: { reversedBy: new Types.ObjectId(reversal.id) } },
    { session },
  );
  await JournalEntryModel.updateOne(
    { _id: new Types.ObjectId(reversal.id) },
    { $set: { reversalOf: original._id } },
    { session },
  );
  return reversal;
}

/** Throws unless the id is an active ledger account of one of the allowed types. */
export async function assertLedgerAccount(
  id: string,
  allowedTypes: readonly LedgerAccountType[] | null,
  session?: ClientSession,
  field = "account",
) {
  if (!Types.ObjectId.isValid(id)) throw new NotFoundError("Ledger account");
  const account = await LedgerAccountModel.findById(id).session(session ?? null).lean();
  if (!account || !account.isActive) {
    throw new BadRequestError("Choose an active ledger account.", { [field]: ["Choose an active ledger account"] });
  }
  if (allowedTypes && !allowedTypes.includes(account.type as LedgerAccountType)) {
    throw new BadRequestError("That ledger account cannot be used here.", { [field]: ["Choose a different account"] });
  }
  return account;
}
