import { Schema } from "mongoose";
import { FUNDING_STATUSES, FUNDING_TYPES, PAYMENT_METHODS } from "@/lib/constants";
import { basisPointsField, objectIdRef, paiseField, trimmedString } from "./_shared";
import { defineModel, type LeanDoc } from "./model";

const fundingRepaymentSchema = new Schema(
  {
    date: { type: Date, required: true },
    amountPaise: { ...paiseField({ required: true }), min: 1 },
    account: objectIdRef("FinancialAccount", true),
    method: { type: String, enum: PAYMENT_METHODS, required: true },
    reference: trimmedString(120),
    notes: trimmedString(500),
    createdBy: objectIdRef("User", true),
  },
  { _id: true, timestamps: { createdAt: true, updatedAt: false } },
);

/**
 * The funding ledger: every rupee put into the business that is not
 * revenue. Owner/personal capital and external investment credit equity;
 * loans and repayable funding credit a liability. None of it is ever
 * classified as income. Business loans are created from Loan Management,
 * which links its Funding record through `loan`.
 */
const fundingSchema = new Schema(
  {
    fundingNumber: { type: String, required: true, unique: true },
    type: { type: String, enum: FUNDING_TYPES, required: true },
    /** Where the money came from, e.g. "Personal savings", "HDFC Bank". */
    source: trimmedString(200, true),
    investorName: trimmedString(200, true),
    amountPaise: { ...paiseField({ required: true }), min: 1 },
    receivedAt: { type: Date, required: true },
    account: objectIdRef("FinancialAccount", true),
    method: { type: String, enum: PAYMENT_METHODS, required: true },
    reference: trimmedString(120),
    interestRateBps: { ...basisPointsField, required: false, default: 0 },
    repaymentTerms: trimmedString(1000),
    purpose: trimmedString(1000),
    /** Repayable funding is a liability; otherwise it is capital (equity). */
    repayable: { type: Boolean, default: false },
    repaidPaise: paiseField(),
    repayments: { type: [fundingRepaymentSchema], default: [] },
    documents: { type: [{ type: Schema.Types.ObjectId, ref: "StoredFile" }], default: [] },
    loan: objectIdRef("Loan"),
    status: { type: String, enum: FUNDING_STATUSES, required: true, default: "active" },
    notes: trimmedString(1000),
    cancelledAt: { type: Date },
    cancelReason: trimmedString(500),
    createdBy: objectIdRef("User", true),
  },
  { timestamps: true },
);

fundingSchema.index({ type: 1, receivedAt: -1 });
fundingSchema.index({ status: 1, receivedAt: -1 });
fundingSchema.index({ loan: 1 }, { unique: true, partialFilterExpression: { loan: { $type: "objectId" } } });

export type FundingDoc = LeanDoc<typeof fundingSchema>;
export const FundingModel = defineModel("Funding", fundingSchema);
