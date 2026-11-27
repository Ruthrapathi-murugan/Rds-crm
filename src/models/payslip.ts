import { Schema } from "mongoose";
import { PAYMENT_METHODS, PAYSLIP_STATUSES, SALARY_PAYMENT_STATUSES } from "@/lib/constants";
import { objectIdRef, paiseField, trimmedString } from "./_shared";
import { salaryComponentSchema } from "./salary-structure";
import { defineModel, type LeanDoc } from "./model";

const halfStep = {
  type: Number,
  default: 0,
  min: 0,
  validate: { validator: (v: number) => Number.isInteger(v * 2), message: "Days must be in steps of 0.5" },
};

/** Attendance figures the payslip was calculated from (frozen at generation/recalculation). */
const attendanceSummarySchema = new Schema(
  {
    calendarDays: { type: Number, default: 0 },
    workingDays: { type: Number, default: 0 },
    payableDays: halfStep,
    presentDays: halfStep,
    halfDays: { type: Number, default: 0 },
    absentDays: halfStep,
    paidLeaveDays: halfStep,
    unpaidLeaveDays: halfStep,
    holidays: { type: Number, default: 0 },
    weeklyOffs: { type: Number, default: 0 },
    notEmployedDays: { type: Number, default: 0 },
    lateDays: { type: Number, default: 0 },
    overtimeMinutes: { type: Number, default: 0 },
  },
  { _id: false },
);

const salaryPaymentSchema = new Schema(
  {
    paidAt: { type: Date, required: true },
    amountPaise: { ...paiseField({ required: true }), min: 1 },
    method: { type: String, enum: PAYMENT_METHODS, required: true },
    account: objectIdRef("FinancialAccount", true),
    reference: trimmedString(120),
    notes: trimmedString(500),
    createdBy: objectIdRef("User", true),
    createdAt: { type: Date, required: true },
  },
  { _id: true },
);

const advanceRecoverySchema = new Schema(
  {
    advance: objectIdRef("SalaryAdvance", true),
    amountPaise: paiseField({ required: true }),
  },
  { _id: false },
);

/**
 * Monthly salary for one employee. Generated as a draft from the salary
 * structure and attendance, approved (posting salary expense to the ledger),
 * then paid in one or more payments.
 *
 * Net = basic + allowances + incentives + bonus + overtime
 *       − attendance deduction − leave deduction − other deductions − advance recovery.
 */
const payslipSchema = new Schema(
  {
    payslipNumber: { type: String, required: true, unique: true },
    employee: objectIdRef("Employee", true),
    /** IST calendar month, "yyyy-MM". */
    month: { type: String, required: true, match: /^\d{4}-\d{2}$/ },
    /** "<employeeId>:<month>" while not cancelled — enforces one live payslip per employee per month. */
    uniqueKey: { type: String },
    status: { type: String, enum: PAYSLIP_STATUSES, required: true, default: "draft" },
    salaryStructure: objectIdRef("SalaryStructure"),
    employeeSnapshot: {
      type: new Schema(
        {
          employeeCode: trimmedString(20),
          fullName: trimmedString(120),
          designation: trimmedString(120),
          department: trimmedString(120),
          joiningDate: { type: Date },
          pan: trimmedString(10),
          bankName: trimmedString(120),
          accountNumber: trimmedString(40),
          ifsc: trimmedString(11),
        },
        { _id: false },
      ),
      default: {},
    },
    attendance: { type: attendanceSummarySchema, default: {} },
    // Earnings
    basicPaise: paiseField(),
    allowances: { type: [salaryComponentSchema], default: [] },
    allowancesPaise: paiseField(),
    incentivesPaise: paiseField(),
    bonusPaise: paiseField(),
    overtimePaise: paiseField(),
    // Deductions
    attendanceDeductionPaise: paiseField(),
    leaveDeductionPaise: paiseField(),
    /** Deductions applied this month (structure deductions + one-off), after capping at gross. */
    otherDeductions: { type: [salaryComponentSchema], default: [] },
    /** One-off deductions entered on this payslip (kept separately so recalculation never loses them). */
    extraDeductions: { type: [salaryComponentSchema], default: [] },
    otherDeductionsPaise: paiseField(),
    advanceRecoveryPaise: paiseField(),
    advanceRecoveries: { type: [advanceRecoverySchema], default: [] },
    // Totals (computed on the server)
    grossEarningsPaise: paiseField(),
    totalDeductionsPaise: paiseField(),
    netPaise: paiseField(),
    paidPaise: paiseField(),
    paymentStatus: { type: String, enum: SALARY_PAYMENT_STATUSES, required: true, default: "pending" },
    payments: { type: [salaryPaymentSchema], default: [] },
    notes: trimmedString(1000),
    approvedBy: objectIdRef("User"),
    approvedAt: { type: Date },
    cancelledAt: { type: Date },
    cancelReason: trimmedString(500),
    createdBy: objectIdRef("User", true),
  },
  { timestamps: true },
);

payslipSchema.index({ uniqueKey: 1 }, { unique: true, partialFilterExpression: { uniqueKey: { $type: "string" } } });
payslipSchema.index({ month: -1, status: 1 });
payslipSchema.index({ employee: 1, month: -1 });
payslipSchema.index({ paymentStatus: 1, status: 1 });

export type PayslipDoc = LeanDoc<typeof payslipSchema>;
export const PayslipModel = defineModel("Payslip", payslipSchema);
