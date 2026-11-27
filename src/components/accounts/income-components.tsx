"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Ban, CheckCircle2, ExternalLink, MoreHorizontal, Pencil, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { ComboboxField } from "@/components/forms/combobox-field";
import { DateField, MoneyField, SelectField, TextareaField, TextField } from "@/components/forms/fields";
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
import { INCOME_CATEGORIES, INCOME_CATEGORY_LABELS, optionsOf, PAYMENT_METHOD_LABELS, PAYMENT_METHODS } from "@/lib/constants";
import { toDateInputValue } from "@/lib/utils/date";
import { incomeFormSchema, markIncomeReceivedSchema, type IncomeFormInput, type MarkIncomeReceivedInput } from "@/lib/validations/income";
import type { Option } from "@/types";
import { ReasonDialog } from "./shared";

const blankIncome = (): IncomeFormInput => ({
  category: "website_development",
  customer: "",
  project: "",
  clientName: "",
  serviceReference: "",
  amount: "",
  date: toDateInputValue(new Date()),
  method: "upi",
  account: "",
  invoiceNumber: "",
  reference: "",
  status: "received",
  remarks: "",
  receipt: "",
});

export type IncomeEditContext = {
  id: string;
  values: IncomeFormInput;
  status: "received" | "pending";
  customerOption: Option | null;
  projectOption: Option | null;
  receipt: UploadedFile | null;
};

export function IncomeFormSheet({
  open,
  onOpenChange,
  accounts,
  edit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accounts: Option[];
  edit?: IncomeEditContext;
}) {
  const router = useRouter();
  const form = useForm<IncomeFormInput>({
    resolver: zodResolver(incomeFormSchema, undefined, { raw: true }),
    defaultValues: edit?.values ?? blankIncome(),
  });
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) form.reset(edit?.values ?? blankIncome());
  }
  const customer = useWatch({ control: form.control, name: "customer" });
  const status = useWatch({ control: form.control, name: "status" });
  const locked = edit?.status === "received";

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      if (edit) {
        await api(`/api/accounts/income/${edit.id}`, { method: "PUT", body: values });
        toast.success("Income updated");
      } else {
        const created = await api<{ id: string; incomeNumber: string }>("/api/accounts/income", { body: values });
        toast.success(`Income ${created.incomeNumber} recorded`, {
          action: { label: "Open", onClick: () => router.push(`/accounts/income/${created.id}`) },
        });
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
      title={edit ? "Edit income" : "Record income"}
      description="Income that does not come through a CRM invoice. Payments against CRM invoices are recorded under Payments and posted automatically — do not enter them here as well."
      onSubmit={onSubmit}
      submitting={form.formState.isSubmitting}
      submitLabel={edit ? "Save changes" : "Record income"}
      wide
    >
      <FieldGroup>
        {locked && (
          <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
            This income is posted to the ledger. Amount, category, date, method and account are locked — cancel it and record it
            again to change them.
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField control={form.control} name="category" label="Category" options={optionsOf(INCOME_CATEGORIES, INCOME_CATEGORY_LABELS)} required disabled={locked} />
          {!edit && (
            <SelectField
              control={form.control}
              name="status"
              label="Status"
              options={[
                { value: "received", label: "Received — money is in" },
                { value: "pending", label: "Pending — still to receive" },
              ]}
              required
            />
          )}
          <ComboboxField
            control={form.control}
            name="customer"
            label="CRM customer"
            optionsUrl="/api/customers/options"
            initialOptions={edit?.customerOption ? [edit.customerOption] : []}
            placeholder="Choose a customer"
            searchPlaceholder="Search customers…"
            onSelectOption={() => form.setValue("project", "")}
            description="Pick an existing customer so client data is not typed twice."
          />
          <ComboboxField
            control={form.control}
            name="project"
            label="Project"
            optionsUrl={customer ? `/api/projects/options?customer=${customer}` : "/api/projects/options"}
            initialOptions={edit?.projectOption ? [edit.projectOption] : []}
            placeholder="Optional"
            searchPlaceholder="Search projects…"
          />
          {!customer && (
            <TextField control={form.control} name="clientName" label="Client name (not in CRM)" className="sm:col-span-2" />
          )}
          <TextField control={form.control} name="serviceReference" label="Service reference" placeholder="e.g. SEO retainer — November" className="sm:col-span-2" />
        </div>
        <FieldSeparator />
        <div className="grid gap-4 sm:grid-cols-2">
          <MoneyField control={form.control} name="amount" label="Amount" required disabled={locked} />
          <DateField control={form.control} name="date" label={status === "pending" && !edit ? "Expected / invoice date" : "Payment date"} required disabled={locked} />
          <SelectField control={form.control} name="method" label="Payment method" options={optionsOf(PAYMENT_METHODS, PAYMENT_METHOD_LABELS)} required disabled={locked} />
          <ComboboxField
            control={form.control}
            name="account"
            label="Received into"
            options={accounts}
            placeholder="Default bank / cash account"
            searchPlaceholder="Search accounts…"
            disabled={locked}
          />
          <TextField control={form.control} name="invoiceNumber" label="Invoice number" description="Reference only (e.g. a manual bill)." />
          <TextField control={form.control} name="reference" label="Transaction reference" placeholder="UTR / UPI ref" />
        </div>
        <FileUploadField
          control={form.control}
          name="receipt"
          label="Receipt"
          category="income_receipt"
          initialFiles={edit?.receipt ? [edit.receipt] : []}
        />
        <TextareaField control={form.control} name="remarks" label="Remarks" rows={3} maxLength={1000} />
      </FieldGroup>
    </FormSheet>
  );
}

export function NewIncomeButton({ accounts }: { accounts: Option[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus className="size-4" aria-hidden="true" /> Record income
      </Button>
      <IncomeFormSheet open={open} onOpenChange={setOpen} accounts={accounts} />
    </>
  );
}

function MarkReceivedSheet({
  open,
  onOpenChange,
  id,
  accounts,
  defaults,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  id: string;
  accounts: Option[];
  defaults: MarkIncomeReceivedInput;
}) {
  const router = useRouter();
  const form = useForm<MarkIncomeReceivedInput>({ resolver: zodResolver(markIncomeReceivedSchema, undefined, { raw: true }), defaultValues: defaults });
  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await api(`/api/accounts/income/${id}/receive`, { body: values });
      toast.success("Marked as received and posted to the ledger");
      onOpenChange(false);
      router.refresh();
    } catch (error) {
      handleFormError(form, error);
    }
  });
  return (
    <FormSheet open={open} onOpenChange={onOpenChange} title="Mark income received" description="Posts the money into the chosen bank or cash account." onSubmit={onSubmit} submitting={form.formState.isSubmitting} submitLabel="Mark received">
      <FieldGroup>
        <DateField control={form.control} name="date" label="Received on" required />
        <SelectField control={form.control} name="method" label="Payment method" options={optionsOf(PAYMENT_METHODS, PAYMENT_METHOD_LABELS)} required />
        <ComboboxField control={form.control} name="account" label="Received into" options={accounts} placeholder="Default bank / cash account" />
        <TextField control={form.control} name="reference" label="Transaction reference" />
      </FieldGroup>
    </FormSheet>
  );
}

export function IncomeActions({
  income,
  accounts,
  canWrite,
  edit,
  variant = "row",
}: {
  income: { id: string; incomeNumber: string; status: "received" | "pending" | "cancelled"; method: MarkIncomeReceivedInput["method"]; accountId: string | null };
  accounts: Option[];
  canWrite: boolean;
  edit?: IncomeEditContext;
  variant?: "row" | "detail";
}) {
  const [editOpen, setEditOpen] = useState(false);
  const [receiveOpen, setReceiveOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const active = income.status !== "cancelled";

  const dialogs = (
    <>
      {edit && <IncomeFormSheet open={editOpen} onOpenChange={setEditOpen} accounts={accounts} edit={edit} />}
      <MarkReceivedSheet
        open={receiveOpen}
        onOpenChange={setReceiveOpen}
        id={income.id}
        accounts={accounts}
        defaults={{ date: toDateInputValue(new Date()), method: income.method, account: income.accountId ?? "", reference: "" }}
      />
      <ReasonDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title={`Cancel ${income.incomeNumber}?`}
        description={
          income.status === "received"
            ? "A reversing ledger entry takes the money back out of the account. The record is kept for audit."
            : "The pending income will be marked cancelled and kept for audit."
        }
        endpoint={`/api/accounts/income/${income.id}/cancel`}
        confirmLabel="Cancel income"
        successMessage={`${income.incomeNumber} cancelled`}
      />
    </>
  );

  if (variant === "detail") {
    if (!canWrite || !active) return null;
    return (
      <>
        {income.status === "pending" && (
          <Button onClick={() => setReceiveOpen(true)}>
            <CheckCircle2 className="size-4" aria-hidden="true" /> Mark received
          </Button>
        )}
        {edit && (
          <Button variant="outline" onClick={() => setEditOpen(true)}>
            <Pencil className="size-4" aria-hidden="true" /> Edit
          </Button>
        )}
        <Button variant="outline" className="text-destructive" onClick={() => setCancelOpen(true)}>
          <Ban className="size-4" aria-hidden="true" /> Cancel
        </Button>
        {dialogs}
      </>
    );
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${income.incomeNumber}`}>
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <Link href={`/accounts/income/${income.id}`}>
              <ExternalLink aria-hidden="true" /> Open
            </Link>
          </DropdownMenuItem>
          {canWrite && active && (
            <>
              {income.status === "pending" && (
                <DropdownMenuItem onSelect={() => setReceiveOpen(true)}>
                  <CheckCircle2 aria-hidden="true" /> Mark received
                </DropdownMenuItem>
              )}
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
