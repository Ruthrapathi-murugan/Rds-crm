"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { ComboboxField } from "@/components/forms/combobox-field";
import { DateField, MoneyField, TextField } from "@/components/forms/fields";
import { FormSheet } from "@/components/forms/form-sheet";
import { Button } from "@/components/ui/button";
import { FieldError, FieldGroup } from "@/components/ui/field";
import { useOptions } from "@/hooks/use-options";
import { api, handleFormError } from "@/lib/client/api";
import { cn } from "@/lib/utils";
import { toDateInputValue } from "@/lib/utils/date";
import { formatINR, rupeesToPaise } from "@/lib/utils/money";
import { manualJournalSchema, type ManualJournalInput } from "@/lib/validations/journal";

const blankLine = () => ({ account: "", debit: "", credit: "", memo: "" });
const blank = (): ManualJournalInput => ({ date: toDateInputValue(new Date()), narration: "", lines: [blankLine(), blankLine()] });

function paiseOf(value: unknown) {
  try {
    return typeof value === "string" && value.trim() ? rupeesToPaise(value) : 0;
  } catch {
    return 0;
  }
}

/** Manual journal with any number of debit/credit lines; must balance before it can be posted. */
export function ManualJournalSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const { options: accounts } = useOptions(open ? "/api/accounts/ledger-accounts/options" : null);
  const form = useForm<ManualJournalInput>({ resolver: zodResolver(manualJournalSchema, undefined, { raw: true }), defaultValues: blank() });
  const { fields, append, remove } = useFieldArray({ control: form.control, name: "lines" });
  const lines = useWatch({ control: form.control, name: "lines" }) ?? [];
  const debits = lines.reduce((t, l) => t + paiseOf(l?.debit), 0);
  const credits = lines.reduce((t, l) => t + paiseOf(l?.credit), 0);
  const balanced = debits === credits && debits > 0;

  useEffect(() => {
    if (open) form.reset(blank());
  }, [open, form]);

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const posted = await api<{ entryNumber: string; id: string }>("/api/accounts/journals", { body: values });
      toast.success(`Journal ${posted.entryNumber} posted`, {
        action: { label: "Open", onClick: () => router.push(`/accounts/banking/journals/${posted.id}`) },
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
      title="Manual journal entry"
      description="For adjustments that no other screen records (corrections, depreciation, owner-paid expenses). Debits must equal credits."
      onSubmit={onSubmit}
      submitting={form.formState.isSubmitting}
      submitLabel="Post journal"
      wide
    >
      <FieldGroup>
        <div className="grid gap-4 sm:grid-cols-3">
          <DateField control={form.control} name="date" label="Date" required max={toDateInputValue(new Date())} />
          <TextField control={form.control} name="narration" label="Narration" required className="sm:col-span-2" />
        </div>
        <div className="flex flex-col gap-3">
          {fields.map((field, index) => (
            <div key={field.id} className="bg-muted/30 grid gap-3 rounded-lg border p-3 sm:grid-cols-[1fr_8rem_8rem_auto] sm:items-start">
              <ComboboxField
                control={form.control}
                name={`lines.${index}.account`}
                label={`Line ${index + 1} account`}
                options={accounts}
                placeholder="Choose an account"
                searchPlaceholder="Search code or name…"
                clearable={false}
              />
              <MoneyField control={form.control} name={`lines.${index}.debit`} label="Debit" />
              <MoneyField control={form.control} name={`lines.${index}.credit`} label="Credit" />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="sm:mt-6"
                disabled={fields.length <= 2}
                onClick={() => remove(index)}
                aria-label={`Remove line ${index + 1}`}
              >
                <Trash2 className="size-4" />
              </Button>
              <TextField control={form.control} name={`lines.${index}.memo`} label="Memo" className="sm:col-span-4" />
            </div>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button type="button" variant="outline" size="sm" onClick={() => append(blankLine())} disabled={fields.length >= 50}>
              <Plus className="size-4" aria-hidden="true" /> Add line
            </Button>
            <div className="flex flex-wrap items-center gap-4 text-sm tabular-nums">
              <span>
                Debits <strong>{formatINR(debits)}</strong>
              </span>
              <span>
                Credits <strong>{formatINR(credits)}</strong>
              </span>
              <span className={cn("font-medium", balanced ? "text-emerald-600 dark:text-emerald-400" : "text-destructive")}>
                {balanced ? "Balanced" : `Difference ${formatINR(Math.abs(debits - credits))}`}
              </span>
            </div>
          </div>
          <FieldError errors={[form.formState.errors.lines?.root ?? (form.formState.errors.lines as { message?: string } | undefined)]} />
        </div>
      </FieldGroup>
    </FormSheet>
  );
}

export function NewJournalButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus className="size-4" aria-hidden="true" /> Manual journal
      </Button>
      <ManualJournalSheet open={open} onOpenChange={setOpen} />
    </>
  );
}
