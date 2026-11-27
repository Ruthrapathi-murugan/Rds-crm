"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { MoreHorizontal, Pencil, Plus, Power } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { SelectField, TextareaField, TextField } from "@/components/forms/fields";
import { FormSheet } from "@/components/forms/form-sheet";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { FieldGroup } from "@/components/ui/field";
import { invalidateOptions } from "@/hooks/use-options";
import { api, handleFormError } from "@/lib/client/api";
import { LEDGER_ACCOUNT_TYPE_LABELS, LEDGER_ACCOUNT_TYPES, optionsOf } from "@/lib/constants";
import { ledgerAccountFormSchema, type LedgerAccountFormInput } from "@/lib/validations/journal";

const EMPTY: LedgerAccountFormInput = { code: "", name: "", type: "expense", description: "" };

export function LedgerAccountSheet({
  open,
  onOpenChange,
  accountId,
  initialValues,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accountId?: string;
  initialValues?: LedgerAccountFormInput;
}) {
  const router = useRouter();
  const form = useForm<LedgerAccountFormInput>({
    resolver: zodResolver(ledgerAccountFormSchema, undefined, { raw: true }),
    defaultValues: initialValues ?? EMPTY,
  });
  useEffect(() => {
    if (open) form.reset(initialValues ?? EMPTY);
  }, [open, initialValues, form]);

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      if (accountId) await api(`/api/accounts/ledger-accounts/${accountId}`, { method: "PUT", body: values });
      else await api("/api/accounts/ledger-accounts", { body: values });
      toast.success(accountId ? "Account updated" : `${values.code} · ${values.name} added`);
      invalidateOptions("/api/accounts/ledger-accounts");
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
      title={accountId ? "Edit ledger account" : "New ledger account"}
      description="Custom accounts for manual journals, e.g. fixed assets or a specific liability. Bank and cash accounts are added under Bank & Cash."
      onSubmit={onSubmit}
      submitting={form.formState.isSubmitting}
      submitLabel={accountId ? "Save changes" : "Add account"}
    >
      <FieldGroup>
        <div className="grid gap-4 sm:grid-cols-3">
          <TextField control={form.control} name="code" label="Code" required placeholder="e.g. 1500" />
          <TextField control={form.control} name="name" label="Name" required className="sm:col-span-2" />
        </div>
        <SelectField control={form.control} name="type" label="Type" options={optionsOf(LEDGER_ACCOUNT_TYPES, LEDGER_ACCOUNT_TYPE_LABELS)} required />
        <TextareaField control={form.control} name="description" label="Description" rows={2} maxLength={300} />
      </FieldGroup>
    </FormSheet>
  );
}

export function NewLedgerAccountButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Plus className="size-4" aria-hidden="true" /> New account
      </Button>
      <LedgerAccountSheet open={open} onOpenChange={setOpen} />
    </>
  );
}

export function LedgerAccountRowActions({
  account,
}: {
  account: { id: string; code: string; name: string; type: LedgerAccountFormInput["type"]; description: string; isActive: boolean };
}) {
  const router = useRouter();
  const [editOpen, setEditOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${account.name}`}>
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setEditOpen(true)}>
            <Pencil aria-hidden="true" /> Edit
          </DropdownMenuItem>
          <DropdownMenuItem variant={account.isActive ? "destructive" : "default"} onSelect={() => setStatusOpen(true)}>
            <Power aria-hidden="true" /> {account.isActive ? "Deactivate" : "Reactivate"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <LedgerAccountSheet
        open={editOpen}
        onOpenChange={setEditOpen}
        accountId={account.id}
        initialValues={{ code: account.code, name: account.name, type: account.type, description: account.description }}
      />
      <ConfirmDialog
        open={statusOpen}
        onOpenChange={setStatusOpen}
        title={account.isActive ? `Deactivate ${account.code} · ${account.name}?` : `Reactivate ${account.name}?`}
        description={account.isActive ? "Only accounts with a zero balance can be deactivated. Past entries are kept." : "The account can be used in journals again."}
        confirmLabel={account.isActive ? "Deactivate" : "Reactivate"}
        destructive={account.isActive}
        onConfirm={async () => {
          await api(`/api/accounts/ledger-accounts/${account.id}/status`, { body: { active: !account.isActive } });
          invalidateOptions("/api/accounts/ledger-accounts");
          toast.success(account.isActive ? "Account deactivated" : "Account reactivated");
          router.refresh();
        }}
      />
    </>
  );
}
