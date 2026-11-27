"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { DateField, MoneyField, SelectField, TextareaField, TextField } from "@/components/forms/fields";
import { FormSheet } from "@/components/forms/form-sheet";
import { Button } from "@/components/ui/button";
import { FieldGroup, FieldSeparator } from "@/components/ui/field";
import { invalidateOptions } from "@/hooks/use-options";
import { api, handleFormError } from "@/lib/client/api";
import { FINANCIAL_ACCOUNT_TYPE_LABELS, FINANCIAL_ACCOUNT_TYPES, optionsOf } from "@/lib/constants";
import { toDateInputValue } from "@/lib/utils/date";
import { moneyAccountFormSchema, type MoneyAccountFormInput } from "@/lib/validations/banking";

export function emptyMoneyAccount(): MoneyAccountFormInput {
  return {
    name: "",
    type: "bank",
    bankName: "",
    accountHolderName: "",
    accountNumber: "",
    ifsc: "",
    branch: "",
    upiId: "",
    openingBalance: "",
    openingDate: toDateInputValue(new Date()),
    notes: "",
  };
}

export function MoneyAccountFormSheet({
  open,
  onOpenChange,
  accountId,
  initialValues,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Present when editing. */
  accountId?: string;
  initialValues?: MoneyAccountFormInput;
}) {
  const router = useRouter();
  const form = useForm<MoneyAccountFormInput>({
    resolver: zodResolver(moneyAccountFormSchema, undefined, { raw: true }),
    defaultValues: initialValues ?? emptyMoneyAccount(),
  });
  const type = useWatch({ control: form.control, name: "type" });
  const editing = Boolean(accountId);

  useEffect(() => {
    if (open) form.reset(initialValues ?? emptyMoneyAccount());
  }, [open, initialValues, form]);

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      if (accountId) {
        await api(`/api/accounts/money-accounts/${accountId}`, { method: "PUT", body: values });
        toast.success("Account updated");
      } else {
        await api("/api/accounts/money-accounts", { body: values });
        toast.success(`${values.name} added`);
      }
      invalidateOptions("/api/accounts/money-accounts");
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
      title={editing ? "Edit account" : "Add bank or cash account"}
      description={
        editing
          ? "Update the name and bank details. The type and opening balance cannot change once money has been recorded."
          : "Every receipt and payment is linked to one of these accounts, so balances are always up to date."
      }
      onSubmit={onSubmit}
      submitting={form.formState.isSubmitting}
      submitLabel={editing ? "Save changes" : "Add account"}
      wide
    >
      <FieldGroup>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField control={form.control} name="name" label="Account name" required placeholder={type === "cash" ? "e.g. Office cash" : "e.g. HDFC Current"} />
          <SelectField
            control={form.control}
            name="type"
            label="Type"
            options={optionsOf(FINANCIAL_ACCOUNT_TYPES, FINANCIAL_ACCOUNT_TYPE_LABELS)}
            disabled={editing}
            required
          />
        </div>
        {type === "bank" && (
          <>
            <FieldSeparator />
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField control={form.control} name="bankName" label="Bank name" required />
              <TextField control={form.control} name="accountHolderName" label="Account holder" />
              <TextField control={form.control} name="accountNumber" label="Account number" inputMode="numeric" autoComplete="off" />
              <TextField control={form.control} name="ifsc" label="IFSC" maxLength={11} autoComplete="off" />
              <TextField control={form.control} name="branch" label="Branch" />
              <TextField control={form.control} name="upiId" label="UPI ID" />
            </div>
          </>
        )}
        <FieldSeparator />
        <div className="grid gap-4 sm:grid-cols-2">
          <MoneyField
            control={form.control}
            name="openingBalance"
            label="Opening balance"
            disabled={editing}
            description={editing ? "Fixed after creation. Correct it with a journal entry." : "Balance on the opening date. Posted against Opening Balance Equity."}
          />
          <DateField control={form.control} name="openingDate" label="Opening date" required disabled={editing} max={toDateInputValue(new Date())} />
        </div>
        <TextareaField control={form.control} name="notes" label="Notes" rows={2} maxLength={500} />
      </FieldGroup>
    </FormSheet>
  );
}

export function NewMoneyAccountButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Plus className="size-4" aria-hidden="true" /> Add account
      </Button>
      <MoneyAccountFormSheet open={open} onOpenChange={setOpen} />
    </>
  );
}
