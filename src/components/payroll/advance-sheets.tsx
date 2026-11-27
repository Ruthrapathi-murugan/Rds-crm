"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { ComboboxField } from "@/components/forms/combobox-field";
import { DateField, MoneyField, SelectField, TextareaField, TextField } from "@/components/forms/fields";
import { FormSheet } from "@/components/forms/form-sheet";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useOptions } from "@/hooks/use-options";
import { api, handleFormError } from "@/lib/client/api";
import { optionsOf, PAYMENT_METHOD_LABELS, PAYMENT_METHODS } from "@/lib/constants";
import { monthKeyOf, shiftMonth } from "@/lib/hr/calendar";
import { toDateInputValue } from "@/lib/utils/date";
import { formatINR, paiseToInput } from "@/lib/utils/money";
import {
  advanceDisburseSchema,
  advanceRepaymentSchema,
  advanceRequestSchema,
  advanceReviewSchema,
  type AdvanceDisburseInput,
  type AdvanceRepaymentInput,
  type AdvanceRequestInput,
  type AdvanceReviewInput,
} from "@/lib/validations/advance";
import { MONEY_ACCOUNT_OPTIONS_URL } from "./salary-payment-sheet";

/** Month input bound to a "yyyy-MM" form value. */
function MonthField({
  value,
  onChange,
  label,
  error,
  description,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  error?: string;
  description?: string;
}) {
  return (
    <Field data-invalid={Boolean(error)}>
      <FieldLabel htmlFor="advance-month">{label}</FieldLabel>
      <Input id="advance-month" type="month" value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={Boolean(error)} />
      {description && <FieldDescription>{description}</FieldDescription>}
      {error && <p className="text-destructive text-sm">{error}</p>}
    </Field>
  );
}

const nextMonth = () => shiftMonth(monthKeyOf(new Date()), 1);

/** Request a salary advance — for yourself, or (HR) for any employee. */
export function AdvanceRequestSheet({
  open,
  onOpenChange,
  canChooseEmployee,
  selfLinked,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canChooseEmployee: boolean;
  selfLinked: boolean;
}) {
  const router = useRouter();
  const [forOther, setForOther] = useState(!selfLinked);
  const blank = (): AdvanceRequestInput => ({ employee: "", amount: "", reason: "", monthlyDeduction: "", recoveryStartMonth: nextMonth() });
  const form = useForm<AdvanceRequestInput>({ resolver: zodResolver(advanceRequestSchema, undefined, { raw: true }), defaultValues: blank() });
  const month = useWatch({ control: form.control, name: "recoveryStartMonth" });

  useEffect(() => {
    if (open) form.reset(blank());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when the sheet opens
  }, [open]);

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const body = forOther ? values : { ...values, employee: "" };
      const created = await api<{ advanceNumber: string }>("/api/hr/advances", { body });
      toast.success(`Advance request ${created.advanceNumber} submitted`);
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
      title="Request salary advance"
      description="The amount is recovered from future salaries once approved and paid."
      onSubmit={onSubmit}
      submitting={form.formState.isSubmitting}
      submitLabel="Submit request"
    >
      <FieldGroup>
        {canChooseEmployee && selfLinked && (
          <Tabs value={forOther ? "other" : "self"} onValueChange={(v) => setForOther(v === "other")}>
            <TabsList className="w-full">
              <TabsTrigger value="self" className="flex-1">
                For me
              </TabsTrigger>
              <TabsTrigger value="other" className="flex-1">
                For an employee
              </TabsTrigger>
            </TabsList>
          </Tabs>
        )}
        {canChooseEmployee && forOther && (
          <ComboboxField
            control={form.control}
            name="employee"
            label="Employee"
            optionsUrl="/api/hr/advances/employee-options"
            placeholder="Choose an employee"
            searchPlaceholder="Search employees…"
            required
          />
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <MoneyField control={form.control} name="amount" label="Amount" required />
          <MoneyField control={form.control} name="monthlyDeduction" label="Proposed monthly deduction" />
        </div>
        <MonthField
          label="Start deducting from"
          value={month ?? ""}
          onChange={(v) => form.setValue("recoveryStartMonth", v, { shouldValidate: true })}
          error={form.formState.errors.recoveryStartMonth?.message}
          description="The approver can change the amount and schedule."
        />
        <TextareaField control={form.control} name="reason" label="Reason" required rows={3} maxLength={1000} />
      </FieldGroup>
    </FormSheet>
  );
}

export type AdvanceForSheets = {
  id: string;
  advanceNumber: string;
  employeeName: string;
  requestedPaise: number;
  approvedPaise: number;
  monthlyDeductionPaise: number;
  recoveryStartMonth: string | null;
  outstandingPaise: number;
};

/** Approve (with amount and schedule) or reject a request. */
export function AdvanceReviewSheet({ open, onOpenChange, advance }: { open: boolean; onOpenChange: (open: boolean) => void; advance: AdvanceForSheets }) {
  const router = useRouter();
  const blank = (): AdvanceReviewInput => ({
    decision: "approve",
    approvedAmount: paiseToInput(advance.requestedPaise),
    monthlyDeduction: paiseToInput(advance.monthlyDeductionPaise || advance.requestedPaise),
    recoveryStartMonth: advance.recoveryStartMonth ?? nextMonth(),
    note: "",
  });
  const form = useForm<AdvanceReviewInput>({ resolver: zodResolver(advanceReviewSchema, undefined, { raw: true }), defaultValues: blank() });
  const decision = useWatch({ control: form.control, name: "decision" });
  const month = useWatch({ control: form.control, name: "recoveryStartMonth" });

  useEffect(() => {
    if (open) form.reset(blank());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when the sheet opens
  }, [open]);

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await api(`/api/hr/advances/${advance.id}/review`, { body: values });
      toast.success(values.decision === "approve" ? "Advance approved" : "Advance rejected");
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
      title={`Review ${advance.advanceNumber}`}
      description={`${advance.employeeName} requested ${formatINR(advance.requestedPaise)}.`}
      onSubmit={onSubmit}
      submitting={form.formState.isSubmitting}
      submitLabel={decision === "approve" ? "Approve" : "Reject"}
    >
      <FieldGroup>
        <Tabs value={decision} onValueChange={(v) => form.setValue("decision", v as "approve" | "reject")}>
          <TabsList className="w-full">
            <TabsTrigger value="approve" className="flex-1">
              Approve
            </TabsTrigger>
            <TabsTrigger value="reject" className="flex-1">
              Reject
            </TabsTrigger>
          </TabsList>
        </Tabs>
        {decision === "approve" && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <MoneyField control={form.control} name="approvedAmount" label="Approved amount" required />
              <MoneyField control={form.control} name="monthlyDeduction" label="Monthly deduction" required />
            </div>
            <MonthField
              label="First payroll month to deduct"
              value={month ?? ""}
              onChange={(v) => form.setValue("recoveryStartMonth", v, { shouldValidate: true })}
              error={form.formState.errors.recoveryStartMonth?.message}
            />
          </>
        )}
        <TextareaField control={form.control} name="note" label={decision === "reject" ? "Reason" : "Note"} required={decision === "reject"} rows={3} maxLength={500} />
      </FieldGroup>
    </FormSheet>
  );
}

/** Pay out an approved advance. */
export function AdvanceDisburseSheet({ open, onOpenChange, advance }: { open: boolean; onOpenChange: (open: boolean) => void; advance: AdvanceForSheets }) {
  const router = useRouter();
  const { options: accounts } = useOptions(open ? MONEY_ACCOUNT_OPTIONS_URL : null);
  const blank = (): AdvanceDisburseInput => ({ paidAt: toDateInputValue(new Date()), method: "bank_transfer", account: "", reference: "" });
  const form = useForm<AdvanceDisburseInput>({ resolver: zodResolver(advanceDisburseSchema, undefined, { raw: true }), defaultValues: blank() });

  useEffect(() => {
    if (open) form.reset(blank());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when the sheet opens
  }, [open]);

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await api(`/api/hr/advances/${advance.id}/disburse`, { body: values });
      toast.success(`Advance of ${formatINR(advance.approvedPaise)} paid`);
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
      title={`Pay out ${advance.advanceNumber}`}
      description={`${formatINR(advance.approvedPaise)} to ${advance.employeeName}. Recovery: ${formatINR(advance.monthlyDeductionPaise)} a month.`}
      onSubmit={onSubmit}
      submitting={form.formState.isSubmitting}
      submitLabel="Record payout"
    >
      <FieldGroup>
        <div className="grid gap-4 sm:grid-cols-2">
          <DateField control={form.control} name="paidAt" label="Payment date" required max={toDateInputValue(new Date())} />
          <SelectField control={form.control} name="method" label="Payment method" options={optionsOf(PAYMENT_METHODS, PAYMENT_METHOD_LABELS)} required />
          <ComboboxField control={form.control} name="account" label="Paid from" options={accounts} placeholder="Default bank / cash account" className="sm:col-span-2" />
          <TextField control={form.control} name="reference" label="Reference / UTR" className="sm:col-span-2" />
        </div>
      </FieldGroup>
    </FormSheet>
  );
}

/** Employee repays an advance directly (outside payroll). */
export function AdvanceRepaySheet({ open, onOpenChange, advance }: { open: boolean; onOpenChange: (open: boolean) => void; advance: AdvanceForSheets }) {
  const router = useRouter();
  const { options: accounts } = useOptions(open ? MONEY_ACCOUNT_OPTIONS_URL : null);
  const blank = (): AdvanceRepaymentInput => ({
    paidAt: toDateInputValue(new Date()),
    amount: paiseToInput(advance.outstandingPaise),
    method: "upi",
    account: "",
    reference: "",
  });
  const form = useForm<AdvanceRepaymentInput>({ resolver: zodResolver(advanceRepaymentSchema, undefined, { raw: true }), defaultValues: blank() });

  useEffect(() => {
    if (open) form.reset(blank());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when the sheet opens
  }, [open]);

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await api(`/api/hr/advances/${advance.id}/repayments`, { body: values });
      toast.success("Repayment recorded");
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
      title={`Record repayment — ${advance.advanceNumber}`}
      description={`${formatINR(advance.outstandingPaise)} outstanding from ${advance.employeeName}.`}
      onSubmit={onSubmit}
      submitting={form.formState.isSubmitting}
      submitLabel="Record repayment"
    >
      <FieldGroup>
        <div className="grid gap-4 sm:grid-cols-2">
          <MoneyField control={form.control} name="amount" label="Amount" required />
          <DateField control={form.control} name="paidAt" label="Date received" required max={toDateInputValue(new Date())} />
          <SelectField control={form.control} name="method" label="Payment method" options={optionsOf(PAYMENT_METHODS, PAYMENT_METHOD_LABELS)} required />
          <ComboboxField control={form.control} name="account" label="Received into" options={accounts} placeholder="Default bank / cash account" />
          <TextField control={form.control} name="reference" label="Reference" className="sm:col-span-2" />
        </div>
      </FieldGroup>
    </FormSheet>
  );
}
