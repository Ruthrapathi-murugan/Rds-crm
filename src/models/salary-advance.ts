import { Schema } from "mongoose";
import { ADVANCE_STATUSES, PAYMENT_METHODS } from "@/lib/constants";
import { objectIdRef, paiseField, trimmedString } from "./_shared";
import { defineModel, type LeanDoc } from "./model";

/** A repayment of an advance: deducted in payroll, or paid back directly. */
const recoverySchema = new Schema(
  {
    date: { type: Date, required: true },
    amountPaise: { ...paiseField({ required: true }), min: 1 },
    kind: { type: String, enum: ["payroll", "direct"], required: true },
    payslip: objectIdRef("Payslip"),
    month: { type: String },
    account: objectIdRef("FinancialAccount"),
    method: { type: String, enum: PAYMENT_METHODS },
    reference: trimmedString(120),
    createdBy: objectIdRef("User", true),
  },
  { _id: true, timestamps: { createdAt: true, updatedAt: false } },
);

/**
 * Salary advance: requested by staff (or entered by HR), approved, paid out
 * (debit Employee Advances), then recovered by monthly payroll deductions
 * or direct repayment until the outstanding balance is zero.
 */
const salaryAdvanceSchema = new Schema(
  {
    advanceNumber: { type: String, required: true, unique: true },
    employee: objectIdRef("Employee", true),
    requestedPaise: { ...paiseField({ required: true }), min: 1 },
    /** Set on approval; may be lower than requested. */
    approvedPaise: paiseField(),
    reason: trimmedString(1000, true),
    status: { type: String, enum: ADVANCE_STATUSES, required: true, default: "requested" },
    /** Amount deducted from each payroll until recovered. */
    monthlyDeductionPaise: paiseField(),
    /** First payroll month ("yyyy-MM") to deduct from. */
    recoveryStartMonth: { type: String, match: /^\d{4}-\d{2}$/ },
    disbursedAt: { type: Date },
    disbursement: {
      type: new Schema(
        {
          account: objectIdRef("FinancialAccount"),
          method: { type: String, enum: PAYMENT_METHODS },
          reference: trimmedString(120),
        },
        { _id: false },
      ),
    },
    recoveredPaise: paiseField(),
    recoveries: { type: [recoverySchema], default: [] },
    reviewedBy: objectIdRef("User"),
    reviewedAt: { type: Date },
    reviewNote: trimmedString(500),
    settledAt: { type: Date },
    createdBy: objectIdRef("User", true),
  },
  { timestamps: true },
);

salaryAdvanceSchema.index({ employee: 1, status: 1, createdAt: -1 });
salaryAdvanceSchema.index({ status: 1, createdAt: -1 });

export type SalaryAdvanceDoc = LeanDoc<typeof salaryAdvanceSchema>;
export const SalaryAdvanceModel = defineModel("SalaryAdvance", salaryAdvanceSchema);
