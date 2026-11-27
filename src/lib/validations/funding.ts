import { z } from "zod";
import { FUNDING_TYPES, PAYMENT_METHODS, REPAYABLE_FUNDING_TYPES } from "@/lib/constants";
import { dateInput, objectId, optionalObjectId, optionalText, percentInput, positiveMoneyInput, requiredText } from "./common";

/** Percentage string; empty → 0 bps. */
export const optionalPercentInput = z
  .union([z.literal("").transform(() => 0), percentInput])
  .optional()
  .transform((v) => v ?? 0);

const documents = z.array(objectId).max(10, "Attach at most 10 files").optional().transform((v) => v ?? []);

export const fundingFormSchema = z
  .object({
    type: z.enum(FUNDING_TYPES, { error: "Choose a funding type" }),
    source: requiredText("Funding source", 200),
    investorName: requiredText("Investor / lender name", 200),
    amount: positiveMoneyInput,
    receivedAt: dateInput,
    account: optionalObjectId,
    method: z.enum(PAYMENT_METHODS, { error: "Choose how it was received" }),
    reference: optionalText(120),
    interestRate: optionalPercentInput,
    repaymentTerms: optionalText(1000),
    purpose: optionalText(1000),
    repayable: z.boolean().optional().transform((v) => v ?? false),
    documents,
    notes: optionalText(1000),
  })
  .refine((v) => v.type !== "business_loan", {
    path: ["type"],
    message: "Register business loans under Loan Management",
  })
  .refine((v) => !v.repayable || (REPAYABLE_FUNDING_TYPES as readonly string[]).includes(v.type), {
    path: ["repayable"],
    message: "Only business funding or other funding can be repayable",
  });
export type FundingFormInput = z.input<typeof fundingFormSchema>;
export type FundingFormData = z.output<typeof fundingFormSchema>;

/** Fields that can change after the money is posted. */
export const fundingUpdateSchema = z.object({
  source: requiredText("Funding source", 200),
  investorName: requiredText("Investor / lender name", 200),
  reference: optionalText(120),
  interestRate: optionalPercentInput,
  repaymentTerms: optionalText(1000),
  purpose: optionalText(1000),
  documents,
  notes: optionalText(1000),
});
export type FundingUpdateInput = z.input<typeof fundingUpdateSchema>;
export type FundingUpdateData = z.output<typeof fundingUpdateSchema>;

export const fundingRepaymentSchema = z.object({
  date: dateInput,
  amount: positiveMoneyInput,
  account: optionalObjectId,
  method: z.enum(PAYMENT_METHODS, { error: "Choose a payment method" }),
  reference: optionalText(120),
  notes: optionalText(500),
});
export type FundingRepaymentInput = z.input<typeof fundingRepaymentSchema>;
export type FundingRepaymentData = z.output<typeof fundingRepaymentSchema>;
