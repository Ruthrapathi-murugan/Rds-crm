/**
 * Pure double-entry rules, shared by the posting service and manual journal
 * validation. Amounts are integer paise.
 */

export type RawJournalLine<TAccount = string> = {
  account: TAccount;
  debitPaise?: number;
  creditPaise?: number;
  memo?: string;
};

export type NormalizedJournalLine<TAccount = string> = {
  account: TAccount;
  debitPaise: number;
  creditPaise: number;
  memo: string;
};

export class JournalRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JournalRuleError";
  }
}

/**
 * Drops all-zero lines and checks the rest: whole non-negative paise, one
 * side per line, at least two lines, debits equal credits and are non-zero.
 * Returns the cleaned lines and the entry total.
 */
export function normalizeJournalLines<TAccount>(lines: readonly RawJournalLine<TAccount>[]): {
  lines: NormalizedJournalLine<TAccount>[];
  totalPaise: number;
} {
  const cleaned: NormalizedJournalLine<TAccount>[] = [];
  let debits = 0;
  let credits = 0;
  for (const line of lines) {
    const debit = line.debitPaise ?? 0;
    const credit = line.creditPaise ?? 0;
    if (!Number.isSafeInteger(debit) || !Number.isSafeInteger(credit) || debit < 0 || credit < 0) {
      throw new JournalRuleError("Journal amounts must be whole, non-negative paise.");
    }
    if (debit === 0 && credit === 0) continue;
    if (debit > 0 && credit > 0) throw new JournalRuleError("A journal line cannot have both a debit and a credit.");
    if (line.account === null || line.account === undefined || line.account === "") {
      throw new JournalRuleError("Every journal line needs an account.");
    }
    cleaned.push({ account: line.account, debitPaise: debit, creditPaise: credit, memo: line.memo ?? "" });
    debits += debit;
    credits += credit;
  }
  if (cleaned.length < 2) throw new JournalRuleError("A journal entry needs at least one debit and one credit line.");
  if (debits !== credits) {
    throw new JournalRuleError(`Debits (${debits}) and credits (${credits}) must be equal.`);
  }
  if (debits === 0) throw new JournalRuleError("A journal entry cannot be for zero.");
  return { lines: cleaned, totalPaise: debits };
}

/** Mirror image of an entry's lines, used for reversals. */
export function reverseLines<T extends { debitPaise: number; creditPaise: number }>(lines: readonly T[]): T[] {
  return lines.map((line) => ({ ...line, debitPaise: line.creditPaise, creditPaise: line.debitPaise }));
}
