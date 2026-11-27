"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Ban, CheckCircle2, ExternalLink, IndianRupee, MoreHorizontal, Pencil, Plus, XCircle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { ComboboxField } from "@/components/forms/combobox-field";
import { DateField, MoneyField, SelectField, SwitchField, TextareaField, TextField } from "@/components/forms/fields";
import { FileUploadField, type UploadedFile } from "@/components/forms/file-upload-field";
import { FormSheet } from "@/components/forms/form-sheet";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FieldGroup, FieldSeparator } from "@/components/ui/field";
import { api, handleFormError } from "@/lib/client/api";
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS, optionsOf, PAYMENT_METHOD_LABELS, PAYMENT_METHODS, type ExpenseStatus } from "@/lib/constants";
import { toDateInputValue } from "@/lib/utils/date";
import { formatINR, rupeesToPaise } from "@/lib/utils/money";
import { expenseFormSchema, payExpenseSchema, type ExpenseFormInput, type PayExpenseInput } from "@/lib/validations/expense";
import type { Option } from "@/types";
import { ReasonDialog } from "./shared";

const blankExpense = (): ExpenseFormInput => ({
  category: "other_expenses",
  description: "",
  vendorName: "",
  vendorPhone: "",
  vendorGstin: "",
  billNumber: "",
  expenseDate: toDateInputValue(new Date()),
  amount: "",
  gst: "",
  attachments: [],
  notes: "",
  payNow: false,
  paidAt: toDateInputValue(new Date()),
  method: "",
  account: "",
  paymentReference: "",
});

function safePaise(value: unknown) {
  try {
    return value === undefined || value === "" ? 0 : rupeesToPaise(String(value));
  } catch {
    return 0;
  }
}

export type ExpenseEditContext = { id: string; values: ExpenseFormInput; attachments: UploadedFile[] };

export function ExpenseFormSheet({
  open,
  onOpenChange,
  accounts,
  canApprove,
  edit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accounts: Option[];
  canApprove: boolean;
  edit?: ExpenseEditContext;
}) {
  const router = useRouter();
  const form = useForm<ExpenseFormInput>({
    resolver: zodResolver(expenseFormSchema, undefined, { raw: true }),
    defaultValues: edit?.values ?? blankExpense(),
  });
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) form.reset(edit?.values ?? blankExpense());
  }
  const [amount, gst, payNow] = useWatch({ control: form.control, name: ["amount", "gst", "payNow"] });
  const total = safePaise(amount) + safePaise(gst);

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      if (edit) {
        const result = await api<{ status: ExpenseStatus }>(`/api/accounts/expenses/${edit.id}`, { method: "PUT", body: values });
        toast.success(result.status === "pending_approval" ? "Expense updated — sent for approval again" : "Expense updated");
      } else {
        const created = await api<{ id: string; expenseNumber: string; status: ExpenseStatus }>("/api/accounts/expenses", { body: values });
        toast.success(
          `Expense ${created.expenseNumber} ${created.status === "paid" ? "recorded and paid" : created.status === "approved" ? "recorded and approved" : "sent for approval"}`,
          { action: { label: "Open", onClick: () => router.push(`/accounts/expenses/${created.id}`) } },
        );
      }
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
      title={edit ? "Edit expense" : "Add expense"}
      description={canApprove ? "You can approve expenses, so this one is approved as you save it." : "The expense goes for approval before it can be paid."}
      onSubmit={onSubmit}
      submitting={form.formState.isSubmitting}
      submitLabel={edit ? "Save changes" : payNow ? "Save and pay" : "Save expense"}
      wide
    >
      <FieldGroup>
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField control={form.control} name="category" label="Category" options={optionsOf(EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS)} required />
          <DateField control={form.control} name="expenseDate" label="Expense / bill date" required />
          <TextField control={form.control} name="description" label="Description" required className="sm:col-span-2" placeholder="e.g. Office broadband — November" />
          <TextField control={form.control} name="vendorName" label="Vendor" />
          <TextField control={form.control} name="vendorPhone" label="Vendor phone" type="tel" inputMode="tel" />
          <TextField control={form.control} name="vendorGstin" label="Vendor GSTIN" />
          <TextField control={form.control} name="billNumber" label="Bill number" />
        </div>
        <FieldSeparator />
        <div className="grid gap-4 sm:grid-cols-3">
          <MoneyField control={form.control} name="amount" label="Amount (before GST)" required />
          <MoneyField control={form.control} name="gst" label="GST on bill" description="Claimed as input tax credit." />
          <div className="flex flex-col justify-center gap-1 rounded-lg border px-3 py-2">
            <span className="text-muted-foreground text-xs">Total</span>
            <span className="text-lg font-semibold tabular-nums">{formatINR(total)}</span>
          </div>
        </div>
        <FileUploadField control={form.control} name="attachments" label="Bills and receipts" category="expense_bill" multiple initialFiles={edit?.attachments ?? []} />
        <TextareaField control={form.control} name="notes" label="Notes" rows={2} maxLength={1000} />
        {canApprove && !edit && (
          <>
            <SwitchField control={form.control} name="payNow" label="Already paid" description="Record the payment now and post it to the ledger." />
            {payNow && (
              <div className="animate-fade-in grid gap-4 sm:grid-cols-2">
                <DateField control={form.control} name="paidAt" label="Paid on" required />
                <SelectField control={form.control} name="method" label="Payment method" options={optionsOf(PAYMENT_METHODS, PAYMENT_METHOD_LABELS)} required />
                <ComboboxField control={form.control} name="account" label="Paid from" options={accounts} placeholder="Default bank / cash account" />
                <TextField control={form.control} name="paymentReference" label="Payment reference" />
              </div>
            )}
          </>
        )}
      </FieldGroup>
    </FormSheet>
  );
}

export function NewExpenseButton({ accounts, canApprove }: { accounts: Option[]; canApprove: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus className="size-4" aria-hidden="true" /> Add expense
      </Button>
      <ExpenseFormSheet open={open} onOpenChange={setOpen} accounts={accounts} canApprove={canApprove} />
    </>
  );
}

function PayExpenseSheet({
  open,
  onOpenChange,
  expense,
  accounts,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  expense: { id: string; expenseNumber: string; totalPaise: number };
  accounts: Option[];
}) {
  const router = useRouter();
  const defaults = (): PayExpenseInput => ({ paidAt: toDateInputValue(new Date()), method: "bank_transfer", account: "", reference: "" });
  const form = useForm<PayExpenseInput>({ resolver: zodResolver(payExpenseSchema, undefined, { raw: true }), defaultValues: defaults() });
  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await api(`/api/accounts/expenses/${expense.id}/pay`, { body: values });
      toast.success(`${expense.expenseNumber} paid`);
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
      title={`Pay ${formatINR(expense.totalPaise)}`}
      description={`Records the payment of ${expense.expenseNumber} and posts it to the ledger.`}
      onSubmit={onSubmit}
      submitting={form.formState.isSubmitting}
      submitLabel="Record payment"
    >
      <FieldGroup>
        <DateField control={form.control} name="paidAt" label="Paid on" required />
        <SelectField control={form.control} name="method" label="Payment method" options={optionsOf(PAYMENT_METHODS, PAYMENT_METHOD_LABELS)} required />
        <ComboboxField control={form.control} name="account" label="Paid from" options={accounts} placeholder="Default bank / cash account" />
        <TextField control={form.control} name="reference" label="Payment reference" placeholder="UTR / cheque no." />
      </FieldGroup>
    </FormSheet>
  );
}

export function ExpenseActions({
  expense,
  accounts,
  permissions,
  edit,
  variant = "row",
}: {
  expense: { id: string; expenseNumber: string; status: ExpenseStatus; totalPaise: number };
  accounts: Option[];
  permissions: { write: boolean; approve: boolean };
  edit?: ExpenseEditContext;
  variant?: "row" | "detail";
}) {
  const [editOpen, setEditOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [approveOpen, setApproveOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const pending = expense.status === "pending_approval";
  const canApprove = permissions.approve && pending;
  const canPay = permissions.write && expense.status === "approved";
  const canEdit = permissions.write && (pending || expense.status === "approved") && Boolean(edit);
  const canCancel = permissions.write && ["pending_approval", "approved", "paid"].includes(expense.status);

  const dialogs = (
    <>
      {edit && <ExpenseFormSheet open={editOpen} onOpenChange={setEditOpen} accounts={accounts} canApprove={permissions.approve} edit={edit} />}
      <PayExpenseSheet open={payOpen} onOpenChange={setPayOpen} expense={expense} accounts={accounts} />
      <ReasonDialog
        open={approveOpen}
        onOpenChange={setApproveOpen}
        title={`Approve ${expense.expenseNumber}?`}
        description={`Approves ${formatINR(expense.totalPaise)} for payment.`}
        endpoint={`/api/accounts/expenses/${expense.id}/approve`}
        confirmLabel="Approve"
        destructive={false}
        field="note"
        optional
        successMessage={`${expense.expenseNumber} approved`}
      />
      <ReasonDialog
        open={rejectOpen}
        onOpenChange={setRejectOpen}
        title={`Reject ${expense.expenseNumber}?`}
        endpoint={`/api/accounts/expenses/${expense.id}/reject`}
        confirmLabel="Reject"
        field="note"
        successMessage={`${expense.expenseNumber} rejected`}
      />
      <ReasonDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title={`Cancel ${expense.expenseNumber}?`}
        description={
          expense.status === "paid"
            ? "A reversing ledger entry puts the money back in the account it was paid from. Use this only if the payment was entered by mistake or refunded."
            : "The expense is kept for audit but will not be paid."
        }
        endpoint={`/api/accounts/expenses/${expense.id}/cancel`}
        confirmLabel="Cancel expense"
        successMessage={`${expense.expenseNumber} cancelled`}
      />
    </>
  );

  if (variant === "detail") {
    return (
      <>
        {canApprove && (
          <>
            <Button onClick={() => setApproveOpen(true)}>
              <CheckCircle2 className="size-4" aria-hidden="true" /> Approve
            </Button>
            <Button variant="outline" onClick={() => setRejectOpen(true)}>
              <XCircle className="size-4" aria-hidden="true" /> Reject
            </Button>
          </>
        )}
        {canPay && (
          <Button onClick={() => setPayOpen(true)}>
            <IndianRupee className="size-4" aria-hidden="true" /> Pay
          </Button>
        )}
        {canEdit && (
          <Button variant="outline" onClick={() => setEditOpen(true)}>
            <Pencil className="size-4" aria-hidden="true" /> Edit
          </Button>
        )}
        {canCancel && (
          <Button variant="outline" className="text-destructive" onClick={() => setCancelOpen(true)}>
            <Ban className="size-4" aria-hidden="true" /> Cancel
          </Button>
        )}
        {dialogs}
      </>
    );
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${expense.expenseNumber}`}>
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <Link href={`/accounts/expenses/${expense.id}`}>
              <ExternalLink aria-hidden="true" /> Open
            </Link>
          </DropdownMenuItem>
          {canApprove && (
            <>
              <DropdownMenuItem onSelect={() => setApproveOpen(true)}>
                <CheckCircle2 aria-hidden="true" /> Approve
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setRejectOpen(true)}>
                <XCircle aria-hidden="true" /> Reject
              </DropdownMenuItem>
            </>
          )}
          {canPay && (
            <DropdownMenuItem onSelect={() => setPayOpen(true)}>
              <IndianRupee aria-hidden="true" /> Pay
            </DropdownMenuItem>
          )}
          {canCancel && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => setCancelOpen(true)}>
                <Ban aria-hidden="true" /> Cancel
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {dialogs}
    </>
  );
}
