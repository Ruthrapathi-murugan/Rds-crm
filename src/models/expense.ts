import { Schema } from "mongoose";
import { EXPENSE_CATEGORIES, EXPENSE_STATUSES, PAYMENT_METHODS } from "@/lib/constants";
import { objectIdRef, paiseField, trimmedString } from "./_shared";
import { defineModel, type LeanDoc } from "./model";

/**
 * A company expense. Flow: pending approval → approved → paid (posted to
 * the ledger: debit the category's expense account and GST input credit,
 * credit the bank/cash account). Expenses entered by an approver can be
 * approved and paid in one step.
 */
const expenseSchema = new Schema(
  {
    expenseNumber: { type: String, required: true, unique: true },
    category: { type: String, enum: EXPENSE_CATEGORIES, required: true },
    description: trimmedString(500, true),
    vendorName: trimmedString(200),
    vendorPhone: trimmedString(30),
    vendorGstin: { ...trimmedString(15), uppercase: true },
    billNumber: trimmedString(60),
    expenseDate: { type: Date, required: true },
    /** Amount before GST. */
    amountPaise: { ...paiseField({ required: true }), min: 1 },
    /** GST charged by the vendor (input tax credit). */
    gstPaise: paiseField(),
    totalPaise: paiseField({ required: true }),
    method: { type: String, enum: PAYMENT_METHODS },
    account: objectIdRef("FinancialAccount"),
    paidAt: { type: Date },
    paymentReference: trimmedString(120),
    status: { type: String, enum: EXPENSE_STATUSES, required: true, default: "pending_approval" },
    attachments: { type: [{ type: Schema.Types.ObjectId, ref: "StoredFile" }], default: [] },
    reviewedBy: objectIdRef("User"),
    reviewedAt: { type: Date },
    reviewNote: trimmedString(500),
    cancelledAt: { type: Date },
    cancelReason: trimmedString(500),
    notes: trimmedString(1000),
    createdBy: objectIdRef("User", true),
  },
  { timestamps: true },
);

expenseSchema.index({ status: 1, expenseDate: -1 });
expenseSchema.index({ category: 1, expenseDate: -1 });
expenseSchema.index({ vendorName: 1 });

export type ExpenseDoc = LeanDoc<typeof expenseSchema>;
export const ExpenseModel = defineModel("Expense", expenseSchema);
