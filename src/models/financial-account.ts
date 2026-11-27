import { Schema } from "mongoose";
import { FINANCIAL_ACCOUNT_TYPES } from "@/lib/constants";
import { objectIdRef, paiseField, trimmedString } from "./_shared";
import { defineModel, type LeanDoc } from "./model";

/**
 * A bank account or cash box. Its balance is never stored: it is the sum of
 * journal lines on its linked ledger account (opening balance included, as
 * an "opening_balance" journal).
 */
const financialAccountSchema = new Schema(
  {
    name: trimmedString(120, true),
    type: { type: String, enum: FINANCIAL_ACCOUNT_TYPES, required: true },
    bankName: trimmedString(120),
    accountHolderName: trimmedString(120),
    accountNumber: trimmedString(40),
    ifsc: { ...trimmedString(11), uppercase: true },
    branch: trimmedString(120),
    upiId: trimmedString(100),
    openingBalancePaise: paiseField(),
    openingDate: { type: Date, required: true },
    ledgerAccount: objectIdRef("LedgerAccount", true),
    isActive: { type: Boolean, default: true },
    notes: trimmedString(500),
    /** Last completed bank reconciliation. */
    lastReconciledAt: { type: Date },
    lastReconciledStatementDate: { type: Date },
    lastReconciledBalancePaise: paiseField({ allowNegative: true }),
    createdBy: objectIdRef("User"),
  },
  { timestamps: true },
);

financialAccountSchema.index({ ledgerAccount: 1 }, { unique: true });
financialAccountSchema.index({ isActive: 1, type: 1, name: 1 });

export type FinancialAccountDoc = LeanDoc<typeof financialAccountSchema>;
export const FinancialAccountModel = defineModel("FinancialAccount", financialAccountSchema);
