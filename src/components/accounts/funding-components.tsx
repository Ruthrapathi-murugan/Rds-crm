"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Ban, Pencil, Plus, Undo2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { ComboboxField } from "@/components/forms/combobox-field";
import { DateField, MoneyField, SelectField, SwitchField, TextareaField, TextField } from "@/components/forms/fields";
import { FileUploadField, type UploadedFile } from "@/components/forms/file-upload-field";
import { FormSheet } from "@/components/forms/form-sheet";
import { Button } from "@/components/ui/button";
import { FieldGroup, FieldSeparator } from "@/components/ui/field";
import { api, handleFormError } from "@/lib/client/api";
import { FUNDING_TYPE_LABELS, FUNDING_TYPES, optionsOf, PAYMENT_METHOD_LABELS, PAYMENT_METHODS, REPAYABLE_FUNDING_TYPES } from "@/lib/constants";
import { toDateInputValue } from "@/lib/utils/date";
import { formatINR, paiseToInput } from "@/lib/utils/money";
import {
  fundingFormSchema,
  fundingRepaymentSchema,
  fundingUpdateSchema,
  type FundingFormInput,
  type FundingRepaymentInput,
  type FundingUpdateInput,
} from "@/lib/validations/funding";
import type { Option } from "@/types";
import { ReasonDialog } from "./shared";

const typeOptions = optionsOf(FUNDING_TYPES, FUNDING_TYPE_LABELS).filter((o) => o.value !== "business_loan");

const blankFunding = (): FundingFormInput => ({
  type: "owner_investment",
  source: "",
  investorName: "",
  amount: "",
  receivedAt: toDateInputValue(new Date()),
  account: "",
  method: "bank_transfer",
  reference: "",
  interestRate: "",
  repaymentTerms: "",
  purpose: "",
  repayable: false,
  documents: [],
  notes: "",
});

function NewFundingSheet({ open, onOpenChange, accounts }: { open: boolean; onOpenChange: (open: boolean) => void; accounts: Option[] }) {
  const router = useRouter();
  const form = useForm<FundingFormInput>({ resolver: zodResolver(fundingFormSchema, undefined, { raw: true }), defaultValues: blankFunding() });
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) form.reset(blankFunding());
  }
  const [type, repayable] = useWatch({ control: form.control, name: ["type", "repayable"] });
  const canBeRepayable = (REPAYABLE_FUNDING_TYPES as readonly string[]).includes(type);

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const created = await api<{ id: string; fundingNumber: string }>("/api/accounts/funding", {
        body: { ...values, repayable: canBeRepayable ? values.repayable : false },
      });
      toast.success(`Funding ${created.fundingNumber} recorded`, {
        action: { label: "Open", onClick: () => router.push(`/accounts/funding/${created.id}`) },
      });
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
      title="Record funding"
      description="Money put into the business. It is recorded as capital or a borrowing — never as revenue. Register bank loans under Loan Management."
      onSubmit={onSubmit}
      submitting={form.formState.isSubmitting}
      submitLabel="Record funding"
      wide
    >
      <FieldGroup>
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField control={form.control} name="type" label="Funding type" options={typeOptions} required />
          <TextField control={form.control} name="source" label="Funding source" required placeholder="e.g. Personal savings" />
          <TextField control={form.control} name="investorName" label="Investor / lender name" required />
          <MoneyField control={form.control} name="amount" label="Amount received" required />
          <DateField control={form.control} name="receivedAt" label="Date received" required />
          <SelectField control={form.control} name="method" label="Received by" options={optionsOf(PAYMENT_METHODS, PAYMENT_METHOD_LABELS)} required />
          <ComboboxField control={form.control} name="account" label="Received into" options={accounts} placeholder="Default bank / cash account" />
          <TextField control={form.control} name="reference" label="Transaction reference" />
        </div>
        {canBeRepayable && (
          <SwitchField
            control={form.control}
            name="repayable"
            label="Has to be repaid"
            description="Recorded as a borrowing (liability) with an outstanding balance instead of capital."
          />
        )}
        <FieldSeparator />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField control={form.control} name="interestRate" label="Interest rate (% per year)" inputMode="decimal" placeholder="0" />
          <TextField control={form.control} name="purpose" label="Purpose of funding" />
          <TextareaField
            control={form.control}
            name="repaymentTerms"
            label="Repayment terms"
            rows={2}
            className="sm:col-span-2"
            description={repayable ? "When and how it will be repaid." : undefined}
          />
        </div>
        <FileUploadField control={form.control} name="documents" label="Supporting documents" category="funding_document" multiple />
        <TextareaField control={form.control} name="notes" label="Notes" rows={2} maxLength={1000} />
      </FieldGroup>
    </FormSheet>
  );
}

export function NewFundingButton({ accounts }: { accounts: Option[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus className="size-4" aria-hidden="true" /> Record funding
      </Button>
      <NewFundingSheet open={open} onOpenChange={setOpen} accounts={accounts} />
    </>
  );
}

export type FundingEditContext = { values: FundingUpdateInput; documents: UploadedFile[] };

export function FundingActions({
  funding,
  accounts,
  edit,
}: {
  funding: { id: string; fundingNumber: string; repayable: boolean; status: string; outstandingPaise: number; hasRepayments: boolean };
  accounts: Option[];
  edit: FundingEditContext;
}) {
  const router = useRouter();
  const [editOpen, setEditOpen] = useState(false);
  const [repayOpen, setRepayOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);

  const editForm = useForm<FundingUpdateInput>({ resolver: zodResolver(fundingUpdateSchema, undefined, { raw: true }), defaultValues: edit.values });
  const repayDefaults = (): FundingRepaymentInput => ({
    date: toDateInputValue(new Date()),
    amount: paiseToInput(funding.outstandingPaise),
    account: "",
    method: "bank_transfer",
    reference: "",
    notes: "",
  });
  const repayForm = useForm<FundingRepaymentInput>({ resolver: zodResolver(fundingRepaymentSchema, undefined, { raw: true }), defaultValues: repayDefaults() });

  const saveEdit = editForm.handleSubmit(async (values) => {
    try {
      await api(`/api/accounts/funding/${funding.id}`, { method: "PUT", body: values });
      toast.success("Funding updated");
      setEditOpen(false);
      router.refresh();
    } catch (error) {
      handleFormError(editForm, error);
    }
  });
  const saveRepayment = repayForm.handleSubmit(async (values) => {
    try {
      await api(`/api/accounts/funding/${funding.id}/repayments`, { body: values });
      toast.success("Repayment recorded");
      setRepayOpen(false);
      router.refresh();
    } catch (error) {
      handleFormError(repayForm, error);
    }
  });

  if (funding.status === "cancelled") return null;
  return (
    <>
      {funding.repayable && funding.status === "active" && (
        <Button
          onClick={() => {
            repayForm.reset(repayDefaults());
            setRepayOpen(true);
          }}
        >
          <Undo2 className="size-4" aria-hidden="true" /> Record repayment
        </Button>
      )}
      <Button
        variant="outline"
        onClick={() => {
          editForm.reset(edit.values);
          setEditOpen(true);
        }}
      >
        <Pencil className="size-4" aria-hidden="true" /> Edit
      </Button>
      {!funding.hasRepayments && (
        <Button variant="outline" className="text-destructive" onClick={() => setCancelOpen(true)}>
          <Ban className="size-4" aria-hidden="true" /> Cancel
        </Button>
      )}

      <FormSheet open={editOpen} onOpenChange={setEditOpen} title="Edit funding" description="Amount, type, date and account are posted to the ledger and cannot change — cancel and re-enter instead." onSubmit={saveEdit} submitting={editForm.formState.isSubmitting} submitLabel="Save changes" wide>
        <FieldGroup>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField control={editForm.control} name="source" label="Funding source" required />
            <TextField control={editForm.control} name="investorName" label="Investor / lender name" required />
            <TextField control={editForm.control} name="reference" label="Transaction reference" />
            <TextField control={editForm.control} name="interestRate" label="Interest rate (% per year)" inputMode="decimal" />
            <TextField control={editForm.control} name="purpose" label="Purpose" className="sm:col-span-2" />
          </div>
          <TextareaField control={editForm.control} name="repaymentTerms" label="Repayment terms" rows={2} />
          <FileUploadField control={editForm.control} name="documents" label="Supporting documents" category="funding_document" multiple initialFiles={edit.documents} />
          <TextareaField control={editForm.control} name="notes" label="Notes" rows={2} />
        </FieldGroup>
      </FormSheet>

      <FormSheet
        open={repayOpen}
        onOpenChange={setRepayOpen}
        title="Record repayment"
        description={`Outstanding ${formatINR(funding.outstandingPaise)}. Reduces the borrowing and is paid from the chosen account.`}
        onSubmit={saveRepayment}
        submitting={repayForm.formState.isSubmitting}
        submitLabel="Record repayment"
      >
        <FieldGroup>
          <MoneyField control={repayForm.control} name="amount" label="Amount repaid" required />
          <DateField control={repayForm.control} name="date" label="Repaid on" required />
          <SelectField control={repayForm.control} name="method" label="Payment method" options={optionsOf(PAYMENT_METHODS, PAYMENT_METHOD_LABELS)} required />
          <ComboboxField control={repayForm.control} name="account" label="Paid from" options={accounts} placeholder="Default bank / cash account" />
          <TextField control={repayForm.control} name="reference" label="Reference" />
          <TextareaField control={repayForm.control} name="notes" label="Notes" rows={2} />
        </FieldGroup>
      </FormSheet>

      <ReasonDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title={`Cancel ${funding.fundingNumber}?`}
        description="A reversing ledger entry removes the money from the account and the capital/borrowing. The record is kept for audit."
        endpoint={`/api/accounts/funding/${funding.id}/cancel`}
        confirmLabel="Cancel funding"
        successMessage={`${funding.fundingNumber} cancelled`}
      />
    </>
  );
}
