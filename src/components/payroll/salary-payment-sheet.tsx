"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { ComboboxField } from "@/components/forms/combobox-field";
import { DateField, MoneyField, SelectField, TextareaField, TextField } from "@/components/forms/fields";
import { FormSheet } from "@/components/forms/form-sheet";
import { FieldGroup } from "@/components/ui/field";
import { useOptions } from "@/hooks/use-options";
import { api, handleFormError } from "@/lib/client/api";
import { optionsOf, PAYMENT_METHOD_LABELS, PAYMENT_METHODS } from "@/lib/constants";
import { toDateInputValue } from "@/lib/utils/date";
import { formatINR, paiseToInput } from "@/lib/utils/money";
import { payMonthSchema, salaryPaymentSchema, type PayMonthInput, type SalaryPaymentInput } from "@/lib/validations/payroll";

export const MONEY_ACCOUNT_OPTIONS_URL = "/api/hr/payroll/money-account-options";

/** Records a (part) salary payment against one approved payslip. */
export function SalaryPaymentSheet({
  open,
  onOpenChange,
  payslipId,
  employeeName,
  duePaise,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  payslipId: string;
  employeeName: string;
  duePaise: number;
}) {
  const router = useRouter();
  const { options: accounts } = useOptions(open ? MONEY_ACCOUNT_OPTIONS_URL : null);
  const blank = (): SalaryPaymentInput => ({
    paidAt: toDateInputValue(new Date()),
    amount: paiseToInput(duePaise),
    method: "bank_transfer",
    account: "",
    reference: "",
    notes: "",
  });
  const form = useForm<SalaryPaymentInput>({ resolver: zodResolver(salaryPaymentSchema, undefined, { raw: true }), defaultValues: blank() });

  useEffect(() => {
    if (open) form.reset(blank());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when the sheet opens
  }, [open]);

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await api(`/api/hr/payroll/${payslipId}/payments`, { body: values });
      toast.success("Salary payment recorded");
      onOpenChange(false);
      router.refresh();
    } catch (error) {
      handleFormError(form, error);
    }
  });

  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Record salary payment"
      description={`${employeeName} · ${formatINR(duePaise)} due`}
      onSubmit={onSubmit}
      submitting={form.formState.isSubmitting}
      submitLabel="Record payment"
    >
      <FieldGroup>
        <div className="grid gap-4 sm:grid-cols-2">
          <MoneyField control={form.control} name="amount" label="Amount" required description="Enter less than the due amount for a part payment." />
          <DateField control={form.control} name="paidAt" label="Payment date" required max={toDateInputValue(new Date())} />
          <SelectField control={form.control} name="method" label="Payment method" options={optionsOf(PAYMENT_METHODS, PAYMENT_METHOD_LABELS)} required />
          <ComboboxField
            control={form.control}
            name="account"
            label="Paid from"
            options={accounts}
            placeholder="Default bank / cash account"
            searchPlaceholder="Search accounts…"
          />
          <TextField control={form.control} name="reference" label="Reference / UTR" className="sm:col-span-2" />
        </div>
        <TextareaField control={form.control} name="notes" label="Notes" rows={2} maxLength={500} />
      </FieldGroup>
    </FormSheet>
  );
}

/** Pays the full outstanding salary of every approved payslip in a month. */
export function PayMonthSheet({
  open,
  onOpenChange,
  month,
  monthLabel,
  pendingPaise,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  month: string;
  monthLabel: string;
  pendingPaise: number;
}) {
  const router = useRouter();
  const { options: accounts } = useOptions(open ? MONEY_ACCOUNT_OPTIONS_URL : null);
  const blank = (): PayMonthInput => ({ month, paidAt: toDateInputValue(new Date()), method: "bank_transfer", account: "", reference: "" });
  const form = useForm<PayMonthInput>({ resolver: zodResolver(payMonthSchema, undefined, { raw: true }), defaultValues: blank() });

  useEffect(() => {
    if (open) form.reset(blank());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when the sheet opens
  }, [open, month]);

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const result = await api<{ paid: number; totalPaise: number; failed: { name: string; error: string }[] }>("/api/hr/payroll/pay-month", {
        body: values,
      });
      if (result.paid) toast.success(`Paid ${result.paid} salar${result.paid === 1 ? "y" : "ies"} totalling ${formatINR(result.totalPaise)}`);
      for (const f of result.failed) toast.error(`${f.name}: ${f.error}`);
      onOpenChange(false);
      router.refresh();
    } catch (error) {
      handleFormError(form, error);
    }
  });

  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title={`Pay ${monthLabel} salaries`}
      description={`Pays what is still due on every approved payslip: ${formatINR(pendingPaise)} in total.`}
      onSubmit={onSubmit}
      submitting={form.formState.isSubmitting}
      submitLabel="Pay all"
    >
      <FieldGroup>
        <div className="grid gap-4 sm:grid-cols-2">
          <DateField control={form.control} name="paidAt" label="Payment date" required max={toDateInputValue(new Date())} />
          <SelectField control={form.control} name="method" label="Payment method" options={optionsOf(PAYMENT_METHODS, PAYMENT_METHOD_LABELS)} required />
          <ComboboxField
            control={form.control}
            name="account"
            label="Paid from"
            options={accounts}
            placeholder="Default bank / cash account"
            searchPlaceholder="Search accounts…"
            className="sm:col-span-2"
          />
          <TextField control={form.control} name="reference" label="Batch reference" className="sm:col-span-2" />
        </div>
      </FieldGroup>
    </FormSheet>
  );
}
