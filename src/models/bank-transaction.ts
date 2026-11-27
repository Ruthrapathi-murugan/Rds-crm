import { Schema } from "mongoose";
import { BANK_TRANSACTION_TYPES, PAYMENT_METHODS } from "@/lib/constants";
import { objectIdRef, paiseField, trimmedString } from "./_shared";
import { defineModel, type LeanDoc } from "./model";

/**
 * A manual bank/cash movement that is not an invoice payment, income,
 * expense, funding, loan or payroll item: deposits (e.g. owner cash),
 * withdrawals (e.g. owner drawings, bank charges) and transfers between
 * accounts. Deposits and withdrawals name the ledger account on the other side.
 */
const bankTransactionSchema = new Schema(
  {
    transactionNumber: { type: String, required: true, unique: true },
    type: { type: String, enum: BANK_TRANSACTION_TYPES, required: true },
    account: objectIdRef("FinancialAccount", true),
    /** Transfers only: the receiving account. */
    toAccount: objectIdRef("FinancialAccount"),
    /** Deposits and withdrawals only: the other side of the entry. */
    counterAccount: objectIdRef("LedgerAccount"),
    amountPaise: { ...paiseField({ required: true }), min: 1 },
    date: { type: Date, required: true },
    method: { type: String, enum: PAYMENT_METHODS },
    reference: trimmedString(120),
    description: trimmedString(500, true),
    status: { type: String, enum: ["posted", "voided"], required: true, default: "posted" },
    voidedAt: { type: Date },
    voidedBy: objectIdRef("User"),
    voidReason: trimmedString(500),
    createdBy: objectIdRef("User", true),
  },
  { timestamps: true },
);

bankTransactionSchema.index({ account: 1, date: -1 });
bankTransactionSchema.index({ toAccount: 1, date: -1 });
bankTransactionSchema.index({ date: -1 });

export type BankTransactionDoc = LeanDoc<typeof bankTransactionSchema>;
export const BankTransactionModel = defineModel("BankTransaction", bankTransactionSchema);
