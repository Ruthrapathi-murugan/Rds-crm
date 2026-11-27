"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useFieldArray, useForm } from "react-hook-form";
import { toast } from "sonner";
import { MoneyField, TextareaField, TextField } from "@/components/forms/fields";
import { FormSheet } from "@/components/forms/form-sheet";
import { Button } from "@/components/ui/button";
import { FieldGroup, FieldLegend, FieldSeparator, FieldSet } from "@/components/ui/field";
import { api, handleFormError } from "@/lib/client/api";
import { formatINR } from "@/lib/utils/money";
import { payslipAdjustSchema, type PayslipAdjustInput } from "@/lib/validations/payroll";

/** Edits the adjustable parts of a draft payslip; the server recalculates every total. */
export function PayslipAdjustSheet({
  open,
  onOpenChange,
  payslipId,
  initialValues,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  payslipId: string;
  initialValues: PayslipAdjustInput;
}) {
  const router = useRouter();
  const form = useForm<PayslipAdjustInput>({
    resolver: zodResolver(payslipAdjustSchema, undefined, { raw: true }),
    defaultValues: initialValues,
  });
  const { fields, append, remove } = useFieldArray({ control: form.control, name: "extraDeductions" });

  useEffect(() => {
    if (open) form.reset(initialValues);
  }, [open, initialValues, form]);

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const result = await api<{ netPaise: number; warnings: string[] }>(`/api/hr/payroll/${payslipId}`, { method: "PATCH", body: values });
      toast.success(`Payslip updated · net ${formatINR(result.netPaise)}`);
      for (const w of result.warnings) toast.warning(w);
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
      title="Adjust payslip"
      description="Add incentives, bonus or one-off deductions. Attendance and salary-structure figures are recalculated automatically."
      onSubmit={onSubmit}
      submitting={form.formState.isSubmitting}
      submitLabel="Save and recalculate"
    >
      <FieldGroup>
        <div className="grid gap-4 sm:grid-cols-2">
          <MoneyField control={form.control} name="incentives" label="Incentives" />
          <MoneyField control={form.control} name="bonus" label="Bonus" />
        </div>
        <FieldSeparator />
        <FieldSet>
          <FieldLegend variant="label">One-off deductions</FieldLegend>
          {fields.length === 0 && <p className="text-muted-foreground text-sm">None. Fixed deductions (PF, professional tax…) come from the salary structure.</p>}
          <div className="flex flex-col gap-3">
            {fields.map((field, index) => (
              <div key={field.id} className="grid grid-cols-[1fr_9rem_auto] items-start gap-2">
                <TextField control={form.control} name={`extraDeductions.${index}.name`} label="Name" />
                <MoneyField control={form.control} name={`extraDeductions.${index}.amount`} label="Amount" />
                <Button type="button" variant="ghost" size="icon-sm" className="mt-7" onClick={() => remove(index)} aria-label="Remove deduction">
                  <Trash2 className="size-4" />
                </Button>
              </div>
            ))}
          </div>
          {fields.length < 10 && (
            <Button type="button" variant="outline" size="sm" className="w-fit" onClick={() => append({ name: "", amount: "" })}>
              <Plus className="size-4" aria-hidden="true" /> Add deduction
            </Button>
          )}
        </FieldSet>
        <TextareaField control={form.control} name="notes" label="Notes" rows={3} maxLength={1000} />
      </FieldGroup>
    </FormSheet>
  );
}
