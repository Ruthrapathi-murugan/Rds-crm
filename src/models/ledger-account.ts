import { Schema } from "mongoose";
import { LEDGER_ACCOUNT_TYPES } from "@/lib/constants";
import { objectIdRef, trimmedString } from "./_shared";
import { defineModel, type LeanDoc } from "./model";

/**
 * Chart of accounts. System accounts carry a stable `key` (e.g.
 * "accounts_receivable") that automatic postings look up; they cannot be
 * deleted or retyped. Every bank/cash account has its own asset ledger
 * account linked through `financialAccount`.
 */
const ledgerAccountSchema = new Schema(
  {
    code: { type: String, required: true, trim: true, maxlength: 12, unique: true },
    name: trimmedString(120, true),
    type: { type: String, enum: LEDGER_ACCOUNT_TYPES, required: true },
    key: { type: String, trim: true, maxlength: 60 },
    isSystem: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
    description: trimmedString(300),
    financialAccount: objectIdRef("FinancialAccount"),
  },
  { timestamps: true },
);

ledgerAccountSchema.index({ key: 1 }, { unique: true, partialFilterExpression: { key: { $type: "string" } } });
ledgerAccountSchema.index({ type: 1, code: 1 });

export type LedgerAccountDoc = LeanDoc<typeof ledgerAccountSchema>;
export const LedgerAccountModel = defineModel("LedgerAccount", ledgerAccountSchema);
