import { Schema } from "mongoose";
import { PAYMENT_METHODS } from "@/lib/constants";
import { objectIdRef, paiseField, trimmedString } from "./_shared";
import { defineModel, type LeanDoc } from "./model";

/** An EMI or part-payment on a loan, split into principal and interest. */
const loanRepaymentSchema = new Schema(
  {
    loan: objectIdRef("Loan", true),
    installment: { type: Number, min: 1 },
    paidAt: { type: Date, required: true },
    principalPaise: paiseField({ required: true }),
    interestPaise: paiseField({ required: true }),
    totalPaise: { ...paiseField({ required: true }), min: 1 },
    account: objectIdRef("FinancialAccount", true),
    method: { type: String, enum: PAYMENT_METHODS, required: true },
    reference: trimmedString(120),
    notes: trimmedString(500),
    status: { type: String, enum: ["recorded", "voided"], required: true, default: "recorded" },
    voidedAt: { type: Date },
    voidedBy: objectIdRef("User"),
    voidReason: trimmedString(500),
    createdBy: objectIdRef("User", true),
  },
  { timestamps: true },
);

loanRepaymentSchema.index({ loan: 1, paidAt: 1 });
loanRepaymentSchema.index({ paidAt: -1 });

export type LoanRepaymentDoc = LeanDoc<typeof loanRepaymentSchema>;
export const LoanRepaymentModel = defineModel("LoanRepayment", loanRepaymentSchema);
