"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { CalendarDays, Clock, Loader2, Palmtree, Plus, Timer, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { Controller, useFieldArray, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { DateField, NumberField, SelectField, SwitchField, TextField } from "@/components/forms/fields";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { api, handleFormError } from "@/lib/client/api";
import { WEEKDAY_LABELS } from "@/lib/constants";
import { hrSettingsSchema, type HrSettingsInput } from "@/lib/validations/accounts-settings";
import { SettingsSection } from "./settings-section";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Working hours, attendance thresholds, overtime, leave quotas and holidays. */
export function HrSettingsForm({ initial, canEdit }: { initial: HrSettingsInput; canEdit: boolean }) {
  const router = useRouter();
  const form = useForm<HrSettingsInput>({ resolver: zodResolver(hrSettingsSchema, undefined, { raw: true }), defaultValues: initial });
  const holidays = useFieldArray({ control: form.control, name: "holidays" });
  const overtimeEnabled = useWatch({ control: form.control, name: "overtimeEnabled" });

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await api("/api/accounts/settings/hr", { method: "PUT", body: values });
      toast.success("HR rules saved");
      form.reset(values);
      router.refresh();
    } catch (error) {
      handleFormError(form, error);
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
      <fieldset disabled={!canEdit || form.formState.isSubmitting} className="flex flex-col gap-6">
        <SettingsSection id="hours" icon={Clock} title="Working hours" description="Used to work out late arrivals, early departures and full or half days.">
          <FieldGroup>
            <div className="grid gap-4 sm:grid-cols-3">
              <TextField control={form.control} name="workdayStart" label="Workday starts" required placeholder="09:30" />
              <TextField control={form.control} name="workdayEnd" label="Workday ends" required placeholder="18:30" />
              <NumberField control={form.control} name="graceMinutes" label="Late after (grace)" min={0} max={240} suffix="min" />
              <NumberField control={form.control} name="fullDayMinutes" label="Full day needs" min={1} max={1440} suffix="min" description="e.g. 480 = 8 hours worked" />
              <NumberField control={form.control} name="halfDayMinutes" label="Half day needs" min={1} max={1440} suffix="min" description="Less than this is absent" />
            </div>
            <Controller
              control={form.control}
              name="weeklyOffDays"
              render={({ field, fieldState }) => {
                const days = (field.value as number[] | undefined) ?? [];
                return (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel>Weekly off days</FieldLabel>
                    <div className="flex flex-wrap gap-2">
                      {WEEKDAY_LABELS.map((label, day) => {
                        const checked = days.includes(day);
                        return (
                          <label key={label} className="has-data-checked:border-primary has-data-checked:bg-primary/5 flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
                            <Checkbox
                              checked={checked}
                              onCheckedChange={(v) => field.onChange(v === true ? [...days, day] : days.filter((d) => d !== day))}
                            />
                            {label}
                          </label>
                        );
                      })}
                    </div>
                    <FieldDescription>Not counted as working days for attendance or salary.</FieldDescription>
                    <FieldError errors={[fieldState.error]} />
                  </Field>
                );
              }}
            />
            <SwitchField control={form.control} name="allowSelfCheckIn" label="Staff can check in and out themselves" description="Otherwise only HR can mark attendance." />
          </FieldGroup>
        </SettingsSection>

        <SettingsSection id="overtime" icon={Timer} title="Overtime" description="Overtime pay = hourly rate (monthly salary ÷ working hours) × overtime hours × multiplier.">
          <FieldGroup>
            <SwitchField control={form.control} name="overtimeEnabled" label="Pay overtime" />
            <div className="grid gap-4 sm:grid-cols-2">
              <NumberField
                control={form.control}
                name="overtimeThresholdMinutes"
                label="Count overtime after"
                min={0}
                max={600}
                suffix="min"
                disabled={!overtimeEnabled}
                description="Minutes past the scheduled end before overtime starts."
              />
              <TextField control={form.control} name="overtimeRate" label="Rate multiplier" disabled={!overtimeEnabled} inputMode="decimal" placeholder="1.5" />
            </div>
          </FieldGroup>
        </SettingsSection>

        <SettingsSection id="leave" icon={Palmtree} title="Leave quotas" description="Days per leave year. Unpaid leave has no quota and is deducted from salary.">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <NumberField control={form.control} name="casualLeaveQuota" label="Casual leave" min={0} max={365} suffix="days" />
            <NumberField control={form.control} name="sickLeaveQuota" label="Sick leave" min={0} max={365} suffix="days" />
            <NumberField control={form.control} name="paidLeaveQuota" label="Paid leave" min={0} max={365} suffix="days" />
            <SelectField
              control={form.control}
              name="leaveYearStartMonth"
              label="Leave year starts in"
              options={MONTHS.map((m, i) => ({ value: String(i + 1), label: m }))}
            />
          </div>
        </SettingsSection>

        <SettingsSection id="holidays" icon={CalendarDays} title="Holidays" description="Paid holidays are not working days and are never counted as absent.">
          <div className="flex flex-col gap-3">
            {holidays.fields.length === 0 && <p className="text-muted-foreground text-sm">No holidays added yet.</p>}
            {holidays.fields.map((field, index) => (
              <div key={field.id} className="grid gap-3 sm:grid-cols-[11rem_1fr_auto] sm:items-start">
                <DateField control={form.control} name={`holidays.${index}.date`} label="Date" required />
                <TextField control={form.control} name={`holidays.${index}.name`} label="Holiday" required placeholder="e.g. Pongal" />
                <Button type="button" variant="ghost" size="icon" className="sm:mt-6" onClick={() => holidays.remove(index)} aria-label="Remove holiday">
                  <Trash2 className="size-4" />
                </Button>
              </div>
            ))}
            <div>
              <Button type="button" variant="outline" size="sm" onClick={() => holidays.append({ date: "", name: "" })} disabled={holidays.fields.length >= 100}>
                <Plus className="size-4" aria-hidden="true" /> Add holiday
              </Button>
            </div>
          </div>
        </SettingsSection>
      </fieldset>
      {canEdit && (
        <div className="bg-background/80 sticky bottom-4 z-10 flex justify-end rounded-xl border p-3 shadow-sm backdrop-blur">
          <Button type="submit" disabled={form.formState.isSubmitting || !form.formState.isDirty}>
            {form.formState.isSubmitting && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
            Save HR rules
          </Button>
        </div>
      )}
    </form>
  );
}
