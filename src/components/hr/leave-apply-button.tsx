"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { ComboboxField } from "@/components/forms/combobox-field";
import { DateField, SelectField, TextareaField } from "@/components/forms/fields";
import { FormSheet } from "@/components/forms/form-sheet";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { useOptions } from "@/hooks/use-options";
import { api, handleFormError } from "@/lib/client/api";
import { LEAVE_TYPE_LABELS, LEAVE_TYPES, optionsOf } from "@/lib/constants";
import { leaveApplySchema, type LeaveApplyInput } from "@/lib/validations/leave";

const EMPTY: LeaveApplyInput = { employee: "", type: "casual", fromDate: "", toDate: "", halfDay: false, reason: "" };

/**
 * Leave application. Approvers may pick an employee (applying on their
 * behalf); everyone else applies for themselves. Days and balance are
 * checked on the server.
 */
export function LeaveApplyButton({ onBehalf, hasOwnRecord }: { onBehalf: boolean; hasOwnRecord: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { options: employees } = useOptions(open && onBehalf ? "/api/hr/employees/options" : null);
  const form = useForm<LeaveApplyInput>({
    resolver: zodResolver(leaveApplySchema, undefined, { raw: true }),
    defaultValues: EMPTY,
  });
  const fromDate = useWatch({ control: form.control, name: "fromDate" });
  const toDate = useWatch({ control: form.control, name: "toDate" });
  const singleDay = Boolean(fromDate) && fromDate === toDate;

  useEffect(() => {
    if (open) form.reset(EMPTY);
  }, [open, form]);

  if (!onBehalf && !hasOwnRecord) return null;

  const submit = form.handleSubmit(async (values) => {
    try {
      const result = await api<{ days: number }>("/api/hr/leave", { body: { ...values, halfDay: singleDay && values.halfDay } });
      toast.success(`Leave request for ${result.days} day(s) submitted`);
      setOpen(false);
      router.refresh();
    } catch (error) {
      handleFormError(form, error);
    }
  });

  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus className="size-4" aria-hidden="true" /> Apply for leave
      </Button>
      <FormSheet
        open={open}
        onOpenChange={setOpen}
        title="Apply for leave"
        description="Weekly offs and holidays inside the range are not counted."
        onSubmit={submit}
        submitting={form.formState.isSubmitting}
        submitLabel="Submit request"
      >
        <FieldGroup>
          {onBehalf && (
            <ComboboxField
              control={form.control}
              name="employee"
              label="Employee"
              options={employees}
              placeholder={hasOwnRecord ? "Myself" : "Choose an employee"}
              searchPlaceholder="Search employees…"
              description="Leave empty to apply for yourself."
            />
          )}
          <SelectField control={form.control} name="type" label="Leave type" options={optionsOf(LEAVE_TYPES, LEAVE_TYPE_LABELS)} required />
          <div className="grid gap-4 sm:grid-cols-2">
            <DateField control={form.control} name="fromDate" label="From" required />
            <DateField control={form.control} name="toDate" label="To" required min={fromDate || undefined} />
          </div>
          <Controller
            control={form.control}
            name="halfDay"
            render={({ field, fieldState }) => (
              <Field orientation="horizontal" data-invalid={fieldState.invalid} data-disabled={!singleDay}>
                <Checkbox id="leave-half-day" checked={Boolean(field.value) && singleDay} disabled={!singleDay} onCheckedChange={(v) => field.onChange(v === true)} />
                <div className="flex flex-col gap-0.5">
                  <FieldLabel htmlFor="leave-half-day">Half day</FieldLabel>
                  <FieldDescription>Only for a single date.</FieldDescription>
                </div>
                <FieldError errors={[fieldState.error]} />
              </Field>
            )}
          />
          <TextareaField control={form.control} name="reason" label="Reason" rows={3} required maxLength={1000} />
        </FieldGroup>
      </FormSheet>
    </>
  );
}
