import { z } from "zod";
import { INCOME_CATEGORIES, PAYMENT_METHODS } from "@/lib/constants";
import { dateInput, optionalObjectId, optionalText, positiveMoneyInput, requiredText } from "./common";

export const incomeFormSchema = z
  .object({
    category: z.enum(INCOME_CATEGORIES, { error: "Choose a category" }),
    customer: optionalObjectId,
    project: optionalObjectId,
    clientName: optionalText(200),
    serviceReference: optionalText(200),
    amount: positiveMoneyInput,
    date: dateInput,
    method: z.enum(PAYMENT_METHODS, { error: "Choose a payment method" }),
    account: optionalObjectId,
    invoiceNumber: optionalText(40),
    reference: optionalText(120),
    /** Only used when creating; later changes go through "Mark received" / "Cancel". */
    status: z.enum(["received", "pending"]),
    remarks: optionalText(1000),
    receipt: optionalObjectId,
  })
  .refine((v) => v.customer || v.clientName, {
    path: ["clientName"],
    message: "Choose a CRM customer or enter the client name",
  });
export type IncomeFormInput = z.input<typeof incomeFormSchema>;
export type IncomeFormData = z.output<typeof incomeFormSchema>;

export const markIncomeReceivedSchema = z.object({
  date: dateInput,
  method: z.enum(PAYMENT_METHODS, { error: "Choose a payment method" }),
  account: optionalObjectId,
  reference: optionalText(120),
});
export type MarkIncomeReceivedInput = z.input<typeof markIncomeReceivedSchema>;
export type MarkIncomeReceivedData = z.output<typeof markIncomeReceivedSchema>;

export const cancelRecordSchema = z.object({ reason: requiredText("Reason", 500) });
export type CancelRecordInput = z.input<typeof cancelRecordSchema>;
