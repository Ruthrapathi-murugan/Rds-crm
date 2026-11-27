"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Landmark, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { MoneyField, SelectField, TextField } from "@/components/forms/fields";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { api, handleFormError } from "@/lib/client/api";
import { accountingSettingsSchema, type AccountingSettingsInput } from "@/lib/validations/accounts-settings";
import type { Option } from "@/types";
import { SettingsSection } from "./settings-section";

/** Default bank/cash accounts and expense approval rules. */
export function AccountingSettingsForm({
  initial,
  bankOptions,
  cashOptions,
  canEdit,
}: {
  initial: AccountingSettingsInput;
  bankOptions: Option[];
  cashOptions: Option[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const form = useForm<AccountingSettingsInput>({
    resolver: zodResolver(accountingSettingsSchema, undefined, { raw: true }),
    defaultValues: initial,
  });

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await api("/api/accounts/settings/accounting", { method: "PUT", body: values });
      toast.success("Accounting settings saved");
      form.reset(values);
      router.refresh();
    } catch (error) {
      handleFormError(form, error);
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate>
      <SettingsSection
        id="accounting"
        icon={Landmark}
        title="Accounting defaults"
        description="Receipts and payments that do not name an account use these defaults (cash payments use the cash account)."
      >
        <fieldset disabled={!canEdit || form.formState.isSubmitting}>
          <FieldGroup>
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField control={form.control} name="defaultBankAccount" label="Default bank account" options={bankOptions} noneLabel="Not set" />
              <SelectField control={form.control} name="defaultCashAccount" label="Default cash account" options={cashOptions} noneLabel="Not set" />
              <MoneyField
                control={form.control}
                name="expenseAutoApproveLimit"
                label="Auto-approve expenses up to"
                description="Expenses at or below this amount skip approval. Leave empty so every expense needs approval."
              />
              <TextField
                control={form.control}
                name="defaultExpenseGstRate"
                label="Default GST rate on expenses (%)"
                inputMode="decimal"
                placeholder="0"
              />
            </div>
            {canEdit && (
              <div className="flex justify-end">
                <Button type="submit" disabled={form.formState.isSubmitting || !form.formState.isDirty}>
                  {form.formState.isSubmitting && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                  Save accounting settings
                </Button>
              </div>
            )}
          </FieldGroup>
        </fieldset>
      </SettingsSection>
    </form>
  );
}
