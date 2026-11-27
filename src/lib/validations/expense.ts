import { z } from "zod";
import { EXPENSE_CATEGORIES, PAYMENT_METHODS } from "@/lib/constants";
import {
  dateInput,
  moneyInput,
  objectId,
  optionalDateInput,
  optionalGstin,
  optionalObjectId,
  optionalPhone,
  optionalText,
  positiveMoneyInput,
  requiredText,
} from "./common";

const optionalMethod = z
  .union([z.enum(PAYMENT_METHODS), z.literal("")])
  .optional()
  .transform((v) => v || null);

export const expenseFormSchema = z
  .object({
    category: z.enum(EXPENSE_CATEGORIES, { error: "Choose a category" }),
    description: requiredText("Description", 500),
    vendorName: optionalText(200),
    vendorPhone: optionalPhone,
    vendorGstin: optionalGstin,
    billNumber: optionalText(60),
    expenseDate: dateInput,
    /** Amount before GST. */
    amount: positiveMoneyInput,
    gst: moneyInput,
    attachments: z.array(objectId).max(10, "Attach at most 10 files").optional().transform((v) => v ?? []),
    notes: optionalText(1000),
    /** Approvers can record the payment while entering the expense. */
    payNow: z.boolean().optional().transform((v) => v ?? false),
    paidAt: optionalDateInput,
    method: optionalMethod,
    account: optionalObjectId,
    paymentReference: optionalText(120),
  })
  .refine((v) => !v.payNow || v.paidAt, { path: ["paidAt"], message: "Choose the payment date" })
  .refine((v) => !v.payNow || v.method, { path: ["method"], message: "Choose a payment method" });
export type ExpenseFormInput = z.input<typeof expenseFormSchema>;
export type ExpenseFormData = z.output<typeof expenseFormSchema>;

export const payExpenseSchema = z.object({
  paidAt: dateInput,
  method: z.enum(PAYMENT_METHODS, { error: "Choose a payment method" }),
  account: optionalObjectId,
  reference: optionalText(120),
});
export type PayExpenseInput = z.input<typeof payExpenseSchema>;
export type PayExpenseData = z.output<typeof payExpenseSchema>;

export const reviewExpenseSchema = z.object({ note: optionalText(500) });
export const rejectExpenseSchema = z.object({ note: requiredText("Reason", 500) });
