import { Schema } from "mongoose";
import { INCOME_CATEGORIES, INCOME_STATUSES, PAYMENT_METHODS } from "@/lib/constants";
import { objectIdRef, paiseField, trimmedString } from "./_shared";
import { defineModel, type LeanDoc } from "./model";

/**
 * Income that does not come through a CRM invoice (those are recorded as
 * Payments and posted to the ledger automatically). Linked to a CRM
 * customer/project where possible so client data is never re-typed.
 * Posted to the ledger when received; pending income is not yet posted.
 */
const incomeSchema = new Schema(
  {
    incomeNumber: { type: String, required: true, unique: true },
    category: { type: String, enum: INCOME_CATEGORIES, required: true },
    customer: objectIdRef("Customer"),
    project: objectIdRef("Project"),
    /** Used only when the payer is not a CRM customer. */
    clientName: trimmedString(200),
    serviceReference: trimmedString(200),
    amountPaise: { ...paiseField({ required: true }), min: 1 },
    date: { type: Date, required: true },
    method: { type: String, enum: PAYMENT_METHODS, required: true },
    account: objectIdRef("FinancialAccount"),
    invoiceNumber: trimmedString(40),
    reference: trimmedString(120),
    status: { type: String, enum: INCOME_STATUSES, required: true, default: "received" },
    receivedAt: { type: Date },
    remarks: trimmedString(1000),
    receipt: objectIdRef("StoredFile"),
    cancelledAt: { type: Date },
    cancelReason: trimmedString(500),
    createdBy: objectIdRef("User", true),
  },
  { timestamps: true },
);

incomeSchema.index({ status: 1, date: -1 });
incomeSchema.index({ category: 1, date: -1 });
incomeSchema.index({ customer: 1, date: -1 });
incomeSchema.index({ project: 1 });

export type IncomeDoc = LeanDoc<typeof incomeSchema>;
export const IncomeModel = defineModel("Income", incomeSchema);
