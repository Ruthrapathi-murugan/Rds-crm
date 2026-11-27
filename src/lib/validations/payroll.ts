import { z } from "zod";
import { PAYMENT_METHODS } from "@/lib/constants";
import { MONTH_PATTERN } from "@/lib/hr/calendar";
import { dateInput, moneyInput, optionalObjectId, optionalText, positiveMoneyInput, requiredText } from "./common";

export const monthInput = z.string().trim().regex(MONTH_PATTERN, "Choose a month");

export const generatePayrollSchema = z.object({ month: monthInput });
export type GeneratePayrollInput = z.input<typeof generatePayrollSchema>;

const extraDeductionSchema = z.object({
  name: requiredText("Deduction name", 80),
  amount: positiveMoneyInput,
});

/** Editable parts of a draft payslip. Everything else is calculated on the server. */
export const payslipAdjustSchema = z
  .object({
    incentives: moneyInput,
    bonus: moneyInput,
    extraDeductions: z.array(extraDeductionSchema).max(10, "At most 10 one-off deductions").default([]),
    notes: optionalText(1000),
  })
  .refine(
    (v) => new Set(v.extraDeductions.map((d) => d.name.toLowerCase())).size === v.extraDeductions.length,
    { path: ["extraDeductions"], message: "Each deduction needs a different name" },
  );
export type PayslipAdjustInput = z.input<typeof payslipAdjustSchema>;
export type PayslipAdjustData = z.output<typeof payslipAdjustSchema>;

export const salaryPaymentSchema = z.object({
  paidAt: dateInput,
  amount: positiveMoneyInput,
  method: z.enum(PAYMENT_METHODS, { error: "Choose a payment method" }),
  account: optionalObjectId,
  reference: optionalText(120),
  notes: optionalText(500),
});
export type SalaryPaymentInput = z.input<typeof salaryPaymentSchema>;
export type SalaryPaymentData = z.output<typeof salaryPaymentSchema>;

/** Pays the outstanding balance of every approved payslip in a month. */
export const payMonthSchema = z.object({
  month: monthInput,
  paidAt: dateInput,
  method: z.enum(PAYMENT_METHODS, { error: "Choose a payment method" }),
  account: optionalObjectId,
  reference: optionalText(120),
});
export type PayMonthInput = z.input<typeof payMonthSchema>;
export type PayMonthData = z.output<typeof payMonthSchema>;

export const cancelPayslipSchema = z.object({ reason: requiredText("Reason", 500) });
