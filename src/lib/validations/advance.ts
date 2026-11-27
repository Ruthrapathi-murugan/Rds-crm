import { z } from "zod";
import { PAYMENT_METHODS } from "@/lib/constants";
import { MONTH_PATTERN } from "@/lib/hr/calendar";
import { dateInput, moneyInput, optionalObjectId, optionalText, positiveMoneyInput, requiredText } from "./common";

const optionalMonth = z
  .union([z.string().trim().regex(MONTH_PATTERN, "Choose a month"), z.literal(""), z.null()])
  .optional()
  .transform((v) => (v ? v : null));

/** Staff ask for their own advance; HR may enter one for any employee (`employee`). */
export const advanceRequestSchema = z
  .object({
    employee: optionalObjectId,
    amount: positiveMoneyInput,
    reason: requiredText("Reason", 1000),
    monthlyDeduction: moneyInput,
    recoveryStartMonth: optionalMonth,
  })
  .refine((v) => v.monthlyDeduction <= v.amount, {
    path: ["monthlyDeduction"],
    message: "Monthly deduction cannot be more than the advance",
  });
export type AdvanceRequestInput = z.input<typeof advanceRequestSchema>;
export type AdvanceRequestData = z.output<typeof advanceRequestSchema>;

export const advanceReviewSchema = z
  .object({
    decision: z.enum(["approve", "reject"]),
    approvedAmount: moneyInput,
    monthlyDeduction: moneyInput,
    recoveryStartMonth: optionalMonth,
    note: optionalText(500),
  })
  .superRefine((v, ctx) => {
    if (v.decision === "reject") {
      if (!v.note) ctx.addIssue({ code: "custom", path: ["note"], message: "Give a reason for rejecting" });
      return;
    }
    if (v.approvedAmount <= 0) ctx.addIssue({ code: "custom", path: ["approvedAmount"], message: "Enter the approved amount" });
    if (v.monthlyDeduction <= 0) ctx.addIssue({ code: "custom", path: ["monthlyDeduction"], message: "Enter the monthly deduction" });
    if (v.monthlyDeduction > v.approvedAmount) {
      ctx.addIssue({ code: "custom", path: ["monthlyDeduction"], message: "Cannot be more than the approved amount" });
    }
    if (!v.recoveryStartMonth) ctx.addIssue({ code: "custom", path: ["recoveryStartMonth"], message: "Choose the first payroll month to deduct" });
  });
export type AdvanceReviewInput = z.input<typeof advanceReviewSchema>;
export type AdvanceReviewData = z.output<typeof advanceReviewSchema>;

export const advanceDisburseSchema = z.object({
  paidAt: dateInput,
  method: z.enum(PAYMENT_METHODS, { error: "Choose a payment method" }),
  account: optionalObjectId,
  reference: optionalText(120),
});
export type AdvanceDisburseInput = z.input<typeof advanceDisburseSchema>;
export type AdvanceDisburseData = z.output<typeof advanceDisburseSchema>;

export const advanceRepaymentSchema = z.object({
  paidAt: dateInput,
  amount: positiveMoneyInput,
  method: z.enum(PAYMENT_METHODS, { error: "Choose a payment method" }),
  account: optionalObjectId,
  reference: optionalText(120),
});
export type AdvanceRepaymentInput = z.input<typeof advanceRepaymentSchema>;
export type AdvanceRepaymentData = z.output<typeof advanceRepaymentSchema>;
