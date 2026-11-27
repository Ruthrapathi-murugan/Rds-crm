import { z } from "zod";
import { BANK_TRANSACTION_TYPES, FINANCIAL_ACCOUNT_TYPES, PAYMENT_METHODS } from "@/lib/constants";
import { rupeesToPaise } from "@/lib/utils/money";
import { dateInput, moneyInput, objectId, optionalObjectId, optionalText, positiveMoneyInput, requiredText } from "./common";

const optionalIfsc = z
  .string()
  .trim()
  .toUpperCase()
  .refine((v) => v === "" || /^[A-Z]{4}0[A-Z0-9]{6}$/.test(v), "Enter a valid 11-character IFSC")
  .optional()
  .transform((v) => v ?? "");

/** Bank or cash account. Type, opening balance and opening date are fixed once created. */
export const moneyAccountFormSchema = z
  .object({
    name: requiredText("Account name", 120),
    type: z.enum(FINANCIAL_ACCOUNT_TYPES),
    bankName: optionalText(120),
    accountHolderName: optionalText(120),
    accountNumber: z
      .string()
      .trim()
      .max(40)
      .refine((v) => v === "" || /^[0-9A-Za-z-]{4,40}$/.test(v), "Use digits and letters only")
      .optional()
      .transform((v) => v ?? ""),
    ifsc: optionalIfsc,
    branch: optionalText(120),
    upiId: optionalText(100),
    openingBalance: moneyInput,
    openingDate: dateInput,
    notes: optionalText(500),
  })
  .refine((v) => v.type === "cash" || v.bankName, { path: ["bankName"], message: "Bank name is required" });
export type MoneyAccountFormInput = z.input<typeof moneyAccountFormSchema>;
export type MoneyAccountFormData = z.output<typeof moneyAccountFormSchema>;

export const bankTransactionFormSchema = z
  .object({
    type: z.enum(BANK_TRANSACTION_TYPES),
    account: objectId,
    toAccount: optionalObjectId,
    counterAccount: optionalObjectId,
    amount: positiveMoneyInput,
    date: dateInput,
    method: z
      .union([z.enum(PAYMENT_METHODS), z.literal("")])
      .optional()
      .transform((v) => (v ? v : null)),
    reference: optionalText(120),
    description: requiredText("Description", 500),
  })
  .refine((v) => v.type !== "transfer" || v.toAccount, { path: ["toAccount"], message: "Choose the account receiving the money" })
  .refine((v) => v.type !== "transfer" || v.toAccount !== v.account, { path: ["toAccount"], message: "Choose a different account" })
  .refine((v) => v.type === "transfer" || v.counterAccount, {
    path: ["counterAccount"],
    message: "Choose what this money is for",
  });
export type BankTransactionFormInput = z.input<typeof bankTransactionFormSchema>;
export type BankTransactionFormData = z.output<typeof bankTransactionFormSchema>;

export const voidReasonSchema = z.object({ reason: requiredText("Reason", 500) });

/** Rupee amount that may be negative (overdrawn statement balance). */
export const signedMoneyInput = z.union([z.string(), z.number()]).transform((value, ctx) => {
  if (value === "") {
    ctx.addIssue({ code: "custom", message: "Enter the statement balance" });
    return z.NEVER;
  }
  try {
    return rupeesToPaise(value);
  } catch {
    ctx.addIssue({ code: "custom", message: "Enter an amount like 12500 or -500.50" });
    return z.NEVER;
  }
});

export const reconcileSchema = z.object({
  statementDate: dateInput,
  statementBalance: signedMoneyInput,
  lines: z.array(z.object({ entry: objectId, line: objectId })).max(5000),
});
export type ReconcileInput = z.input<typeof reconcileSchema>;
export type ReconcileData = z.output<typeof reconcileSchema>;
