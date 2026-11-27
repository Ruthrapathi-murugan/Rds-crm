import { z } from "zod";
import { INTEREST_METHODS, PAYMENT_METHODS } from "@/lib/constants";
import { dateInput, moneyInput, objectId, optionalObjectId, optionalText, percentInput, positiveMoneyInput, requiredText } from "./common";

const documents = z.array(objectId).max(10, "Attach at most 10 files").optional().transform((v) => v ?? []);

export const loanFormSchema = z
  .object({
    lenderName: requiredText("Lender name", 200),
    lenderContact: optionalText(200),
    loanAccountNumber: optionalText(60),
    principal: positiveMoneyInput,
    interestRate: percentInput,
    interestMethod: z.enum(INTEREST_METHODS),
    tenureMonths: z
      .union([z.string(), z.number()])
      .transform((v) => Number(v))
      .pipe(z.number({ error: "Enter the tenure in months" }).int("Whole months only").min(1, "At least 1 month").max(600, "At most 600 months")),
    startDate: dateInput,
    firstEmiDate: dateInput,
    disbursedTo: optionalObjectId,
    method: z.enum(PAYMENT_METHODS, { error: "Choose how the loan was received" }),
    reference: optionalText(120),
    purpose: optionalText(1000),
    documents,
    notes: optionalText(1000),
  })
  .refine((v) => v.firstEmiDate.getTime() >= v.startDate.getTime(), {
    path: ["firstEmiDate"],
    message: "The first EMI cannot be before the loan start date",
  });
export type LoanFormInput = z.input<typeof loanFormSchema>;
export type LoanFormData = z.output<typeof loanFormSchema>;

export const loanUpdateSchema = z.object({
  lenderName: requiredText("Lender name", 200),
  lenderContact: optionalText(200),
  loanAccountNumber: optionalText(60),
  purpose: optionalText(1000),
  documents,
  notes: optionalText(1000),
});
export type LoanUpdateInput = z.input<typeof loanUpdateSchema>;
export type LoanUpdateData = z.output<typeof loanUpdateSchema>;

export const loanRepaymentSchema = z
  .object({
    installment: z
      .union([z.string(), z.number()])
      .optional()
      .transform((v) => (v === undefined || v === "" ? null : Number(v)))
      .pipe(z.number().int().min(1).max(600).nullable()),
    paidAt: dateInput,
    principal: moneyInput,
    interest: moneyInput,
    account: optionalObjectId,
    method: z.enum(PAYMENT_METHODS, { error: "Choose a payment method" }),
    reference: optionalText(120),
    notes: optionalText(500),
  })
  .refine((v) => v.principal + v.interest > 0, { path: ["principal"], message: "Enter the principal and/or interest paid" });
export type LoanRepaymentInput = z.input<typeof loanRepaymentSchema>;
export type LoanRepaymentData = z.output<typeof loanRepaymentSchema>;
