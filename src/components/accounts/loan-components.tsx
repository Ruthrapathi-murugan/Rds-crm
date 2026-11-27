"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Ban, IndianRupee, Pencil, Plus, Undo2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { ComboboxField } from "@/components/forms/combobox-field";
import { DateField, MoneyField, NumberField, SelectField, TextareaField, TextField } from "@/components/forms/fields";
import { FileUploadField, type UploadedFile } from "@/components/forms/file-upload-field";
import { FormSheet } from "@/components/forms/form-sheet";
import { Button } from "@/components/ui/button";
import { FieldGroup, FieldSeparator } from "@/components/ui/field";
import { buildLoanSchedule } from "@/lib/accounting/loan-schedule";
import { api, handleFormError } from "@/lib/client/api";
import { INTEREST_METHOD_LABELS, INTEREST_METHODS, optionsOf, PAYMENT_METHOD_LABELS, PAYMENT_METHODS, type InterestMethod } from "@/lib/constants";
import { toDateInputValue } from "@/lib/utils/date";
import { formatINR, paiseToInput, percentToBasisPoints, rupeesToPaise } from "@/lib/utils/money";
import {
  loanFormSchema,
  loanRepaymentSchema,
  loanUpdateSchema,
  type LoanFormInput,
  type LoanRepaymentInput,
  type LoanUpdateInput,
} from "@/lib/validations/loan";
import type { Option } from "@/types";
import { ReasonDialog } from "./shared";

const blankLoan = (): LoanFormInput => ({
  lenderName: "",
  lenderContact: "",
  loanAccountNumber: "",
  principal: "",
  interestRate: "",
  interestMethod: "reducing_balance",
  tenureMonths: "12",
  startDate: toDateInputValue(new Date()),
  firstEmiDate: "",
  disbursedTo: "",
  method: "bank_transfer",
  reference: "",
  purpose: "",
  documents: [],
  notes: "",
});

/** Live EMI preview while typing; the server recomputes the schedule on save. */
function useEmiPreview(values: { principal: unknown; interestRate: unknown; tenureMonths: unknown; interestMethod: unknown; firstEmiDate: unknown }) {
  try {
    const principalPaise = rupeesToPaise(String(values.principal ?? ""));
    const annualRateBps = percentToBasisPoints(String(values.interestRate ?? ""));
    const tenureMonths = Number(values.tenureMonths);
    if (principalPaise <= 0 || !Number.isInteger(tenureMonths) || tenureMonths < 1 || tenureMonths > 600) return null;
    const schedule = buildLoanSchedule({
      principalPaise,
      annualRateBps,
      tenureMonths,
      method: values.interestMethod as InterestMethod,
      firstEmiKey: /^\d{4}-\d{2}-\d{2}$/.test(String(values.firstEmiDate)) ? String(values.firstEmiDate) : "2000-01-01",
    });
    return { emi: schedule.emiPaise, interest: schedule.totalInterestPaise, total: principalPaise + schedule.totalInterestPaise };
  } catch {
    return null;
  }
}

function NewLoanSheet({ open, onOpenChange, accounts }: { open: boolean; onOpenChange: (open: boolean) => void; accounts: Option[] }) {
  const router = useRouter();
  const form = useForm<LoanFormInput>({ resolver: zodResolver(loanFormSchema, undefined, { raw: true }), defaultValues: blankLoan() });
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) form.reset(blankLoan());
  }
  const [principal, interestRate, tenureMonths, interestMethod, firstEmiDate] = useWatch({
    control: form.control,
    name: ["principal", "interestRate", "tenureMonths", "interestMethod", "firstEmiDate"],
  });
  const preview = useEmiPreview({ principal, interestRate, tenureMonths, interestMethod, firstEmiDate });

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const created = await api<{ id: string; loanNumber: string }>("/api/accounts/loans", { body: values });
      toast.success(`Loan ${created.loanNumber} registered`);
      onOpenChange(false);
      router.push(`/accounts/loans/${created.id}`);
      router.refresh();
    } catch (error) {
      handleFormError(form, error);
    }
  });

  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Register loan"
      description="The loan amount is added to the account it was paid into and to Loans Payable (a liability) — it is not income."
      onSubmit={onSubmit}
      submitting={form.formState.isSubmitting}
      submitLabel="Register loan"
      wide
    >
      <FieldGroup>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField control={form.control} name="lenderName" label="Lender" required placeholder="e.g. State Bank of India" />
          <TextField control={form.control} name="lenderContact" label="Lender contact" placeholder="Branch, phone or email" />
          <TextField control={form.control} name="loanAccountNumber" label="Loan account number" />
          <MoneyField control={form.control} name="principal" label="Principal amount" required />
          <TextField control={form.control} name="interestRate" label="Interest rate (% per year)" required inputMode="decimal" placeholder="e.g. 11.5" />
          <SelectField control={form.control} name="interestMethod" label="Interest method" options={optionsOf(INTEREST_METHODS, INTEREST_METHOD_LABELS)} required />
          <NumberField control={form.control} name="tenureMonths" label="Tenure" min={1} max={600} suffix="months" required />
          <DateField control={form.control} name="startDate" label="Loan start / disbursal date" required />
          <DateField control={form.control} name="firstEmiDate" label="First EMI date" required />
        </div>
        {preview && (
          <div className="bg-primary/5 grid gap-2 rounded-lg border p-3 text-sm sm:grid-cols-3">
            <span>
              <span className="text-muted-foreground block text-xs">EMI</span>
              <span className="font-semibold tabular-nums">{formatINR(preview.emi)}</span>
            </span>
            <span>
              <span className="text-muted-foreground block text-xs">Total interest</span>
              <span className="font-semibold tabular-nums">{formatINR(preview.interest)}</span>
            </span>
            <span>
              <span className="text-muted-foreground block text-xs">Total repayable</span>
              <span className="font-semibold tabular-nums">{formatINR(preview.total)}</span>
            </span>
          </div>
        )}
        <FieldSeparator />
        <div className="grid gap-4 sm:grid-cols-2">
          <ComboboxField control={form.control} name="disbursedTo" label="Paid into" options={accounts} placeholder="Default bank account" />
          <SelectField control={form.control} name="method" label="Received by" options={optionsOf(PAYMENT_METHODS, PAYMENT_METHOD_LABELS)} required />
          <TextField control={form.control} name="reference" label="Disbursal reference" />
          <TextField control={form.control} name="purpose" label="Purpose" />
        </div>
        <FileUploadField control={form.control} name="documents" label="Loan documents" category="loan_document" multiple description="Sanction letter, agreement, repayment schedule…" />
        <TextareaField control={form.control} name="notes" label="Notes" rows={2} />
      </FieldGroup>
    </FormSheet>
  );
}

export function NewLoanButton({ accounts }: { accounts: Option[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus className="size-4" aria-hidden="true" /> Register loan
      </Button>
      <NewLoanSheet open={open} onOpenChange={setOpen} accounts={accounts} />
    </>
  );
}

export type LoanEditContext = { values: LoanUpdateInput; documents: UploadedFile[] };

export function LoanActions({
  loan,
  accounts,
  edit,
  suggestion,
}: {
  loan: { id: string; loanNumber: string; status: string; outstandingPaise: number; hasRepayments: boolean };
  accounts: Option[];
  edit: LoanEditContext;
  suggestion: { installment: number | null; principalPaise: number; interestPaise: number };
}) {
  const router = useRouter();
  const [editOpen, setEditOpen] = useState(false);
  const [repayOpen, setRepayOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const editForm = useForm<LoanUpdateInput>({ resolver: zodResolver(loanUpdateSchema, undefined, { raw: true }), defaultValues: edit.values });
  const repayDefaults = (): LoanRepaymentInput => ({
    installment: suggestion.installment ? String(suggestion.installment) : "",
    paidAt: toDateInputValue(new Date()),
    principal: paiseToInput(suggestion.principalPaise),
    interest: paiseToInput(suggestion.interestPaise),
    account: "",
    method: "bank_transfer",
    reference: "",
    notes: "",
  });
  const repayForm = useForm<LoanRepaymentInput>({ resolver: zodResolver(loanRepaymentSchema, undefined, { raw: true }), defaultValues: repayDefaults() });
  const [principal, interest] = useWatch({ control: repayForm.control, name: ["principal", "interest"] });
  let total = 0;
  try {
    total = rupeesToPaise(String(principal || "0")) + rupeesToPaise(String(interest || "0"));
  } catch {
    total = 0;
  }

  const saveEdit = editForm.handleSubmit(async (values) => {
    try {
      await api(`/api/accounts/loans/${loan.id}`, { method: "PUT", body: values });
      toast.success("Loan updated");
      setEditOpen(false);
      router.refresh();
    } catch (error) {
      handleFormError(editForm, error);
    }
  });
  const saveRepayment = repayForm.handleSubmit(async (values) => {
    try {
      const result = await api<{ status: string }>(`/api/accounts/loans/${loan.id}/repayments`, { body: values });
      toast.success(result.status === "closed" ? "Repayment recorded — loan closed" : "Repayment recorded");
      setRepayOpen(false);
      router.refresh();
    } catch (error) {
      handleFormError(repayForm, error);
    }
  });

  if (loan.status === "cancelled") return null;
  return (
    <>
      {loan.status === "active" && (
        <Button
          onClick={() => {
            repayForm.reset(repayDefaults());
            setRepayOpen(true);
          }}
        >
          <IndianRupee className="size-4" aria-hidden="true" /> Record repayment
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
      {!loan.hasRepayments && (
        <Button variant="outline" className="text-destructive" onClick={() => setCancelOpen(true)}>
          <Ban className="size-4" aria-hidden="true" /> Cancel loan
        </Button>
      )}

      <FormSheet open={editOpen} onOpenChange={setEditOpen} title="Edit loan" description="Amount, rate and tenure are fixed once registered." onSubmit={saveEdit} submitting={editForm.formState.isSubmitting} submitLabel="Save changes">
        <FieldGroup>
          <TextField control={editForm.control} name="lenderName" label="Lender" required />
          <TextField control={editForm.control} name="lenderContact" label="Lender contact" />
          <TextField control={editForm.control} name="loanAccountNumber" label="Loan account number" />
          <TextField control={editForm.control} name="purpose" label="Purpose" />
          <FileUploadField control={editForm.control} name="documents" label="Loan documents" category="loan_document" multiple initialFiles={edit.documents} />
          <TextareaField control={editForm.control} name="notes" label="Notes" rows={2} />
        </FieldGroup>
      </FormSheet>

      <FormSheet
        open={repayOpen}
        onOpenChange={setRepayOpen}
        title="Record loan repayment"
        description={`Outstanding principal ${formatINR(loan.outstandingPaise)}. Defaults to the next EMI; change the split for part-payments or foreclosure.`}
        onSubmit={saveRepayment}
        submitting={repayForm.formState.isSubmitting}
        submitLabel={`Pay ${formatINR(total)}`}
      >
        <FieldGroup>
          <NumberField control={repayForm.control} name="installment" label="EMI number" min={1} max={600} description="Leave empty for a part-payment outside the schedule." />
          <div className="grid gap-4 sm:grid-cols-2">
            <MoneyField control={repayForm.control} name="principal" label="Principal" />
            <MoneyField control={repayForm.control} name="interest" label="Interest" />
          </div>
          <DateField control={repayForm.control} name="paidAt" label="Paid on" required />
          <SelectField control={repayForm.control} name="method" label="Payment method" options={optionsOf(PAYMENT_METHODS, PAYMENT_METHOD_LABELS)} required />
          <ComboboxField control={repayForm.control} name="account" label="Paid from" options={accounts} placeholder="Default bank / cash account" />
          <TextField control={repayForm.control} name="reference" label="Reference" />
          <TextareaField control={repayForm.control} name="notes" label="Notes" rows={2} />
        </FieldGroup>
      </FormSheet>

      <ReasonDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title={`Cancel ${loan.loanNumber}?`}
        description="For a loan entered by mistake. A reversing ledger entry removes the disbursement; the record is kept for audit."
        endpoint={`/api/accounts/loans/${loan.id}/cancel`}
        confirmLabel="Cancel loan"
        successMessage={`${loan.loanNumber} cancelled`}
      />
    </>
  );
}

export function VoidRepaymentButton({ loanId, repaymentId, label }: { loanId: string; repaymentId: string; label: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setOpen(true)}>
        <Undo2 className="size-3.5" aria-hidden="true" /> Void
      </Button>
      <ReasonDialog
        open={open}
        onOpenChange={setOpen}
        title={`Void repayment of ${label}?`}
        description="The ledger entry is reversed and the outstanding balance goes back up (a closed loan is reopened)."
        endpoint={`/api/accounts/loans/${loanId}/repayments/${repaymentId}/void`}
        confirmLabel="Void repayment"
        successMessage="Repayment voided"
      />
    </>
  );
}
