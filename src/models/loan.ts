import { Schema } from "mongoose";
import { INTEREST_METHODS, LOAN_STATUSES } from "@/lib/constants";
import { basisPointsField, objectIdRef, paiseField, trimmedString } from "./_shared";
import { defineModel, type LeanDoc } from "./model";

const scheduleRowSchema = new Schema(
  {
    installment: { type: Number, required: true, min: 1 },
    dueDate: { type: Date, required: true },
    openingPaise: paiseField({ required: true }),
    principalPaise: paiseField({ required: true }),
    interestPaise: paiseField({ required: true }),
    emiPaise: paiseField({ required: true }),
    closingPaise: paiseField({ required: true }),
  },
  { _id: false },
);

/**
 * A business loan. The disbursement is recorded in the funding ledger (a
 * Funding record of type "business_loan") and credits Loans Payable.
 * Repayments split into principal (reduces the liability) and interest
 * (an expense). The schedule is computed on the server at registration.
 */
const loanSchema = new Schema(
  {
    loanNumber: { type: String, required: true, unique: true },
    lenderName: trimmedString(200, true),
    lenderContact: trimmedString(200),
    loanAccountNumber: trimmedString(60),
    principalPaise: { ...paiseField({ required: true }), min: 1 },
    /** Annual interest rate. */
    interestRateBps: { ...basisPointsField, required: true },
    interestMethod: { type: String, enum: INTEREST_METHODS, required: true, default: "reducing_balance" },
    tenureMonths: { type: Number, required: true, min: 1, max: 600 },
    startDate: { type: Date, required: true },
    firstEmiDate: { type: Date, required: true },
    emiPaise: paiseField({ required: true }),
    schedule: { type: [scheduleRowSchema], default: [] },
    /** Bank/cash account the loan was paid into. */
    disbursedTo: objectIdRef("FinancialAccount", true),
    funding: objectIdRef("Funding"),
    principalRepaidPaise: paiseField(),
    interestPaidPaise: paiseField(),
    outstandingPaise: paiseField(),
    status: { type: String, enum: LOAN_STATUSES, required: true, default: "active" },
    closedAt: { type: Date },
    purpose: trimmedString(1000),
    documents: { type: [{ type: Schema.Types.ObjectId, ref: "StoredFile" }], default: [] },
    notes: trimmedString(1000),
    createdBy: objectIdRef("User", true),
  },
  { timestamps: true },
);

loanSchema.index({ status: 1, startDate: -1 });

export type LoanDoc = LeanDoc<typeof loanSchema>;
export const LoanModel = defineModel("Loan", loanSchema);
