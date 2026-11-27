import { z } from "zod";
import { LEDGER_ACCOUNT_TYPES } from "@/lib/constants";
import { dateInput, moneyInput, objectId, optionalText, requiredText } from "./common";

export const journalLineSchema = z.object({
  account: objectId,
  debit: moneyInput,
  credit: moneyInput,
  memo: optionalText(300),
});

/** Manual journal: every line has one side, and debits equal credits. */
export const manualJournalSchema = z
  .object({
    date: dateInput,
    narration: requiredText("Narration", 500),
    lines: z.array(journalLineSchema).min(2, "Add at least two lines").max(50, "At most 50 lines"),
  })
  .superRefine((value, ctx) => {
    let debits = 0;
    let credits = 0;
    value.lines.forEach((line, i) => {
      if (line.debit > 0 && line.credit > 0) {
        ctx.addIssue({ code: "custom", path: ["lines", i, "credit"], message: "Enter either a debit or a credit" });
      }
      if (line.debit === 0 && line.credit === 0) {
        ctx.addIssue({ code: "custom", path: ["lines", i, "debit"], message: "Enter an amount" });
      }
      debits += line.debit;
      credits += line.credit;
    });
    if (debits !== credits) {
      ctx.addIssue({ code: "custom", path: ["lines"], message: "Total debits must equal total credits" });
    }
  });
export type ManualJournalInput = z.input<typeof manualJournalSchema>;
export type ManualJournalData = z.output<typeof manualJournalSchema>;

export const reverseJournalSchema = z.object({ reason: requiredText("Reason", 300) });

export const ledgerAccountFormSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[0-9A-Za-z-]{1,12}$/, "Use up to 12 letters, digits or dashes"),
  name: requiredText("Account name", 120),
  type: z.enum(LEDGER_ACCOUNT_TYPES),
  description: optionalText(300),
});
export type LedgerAccountFormInput = z.input<typeof ledgerAccountFormSchema>;
export type LedgerAccountFormData = z.output<typeof ledgerAccountFormSchema>;
