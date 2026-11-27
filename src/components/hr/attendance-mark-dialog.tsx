"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { SelectField, TextareaField, TextField } from "@/components/forms/fields";
import { api, handleFormError } from "@/lib/client/api";
import { ATTENDANCE_STATUS_LABELS, ATTENDANCE_STATUSES } from "@/lib/constants";
import { formatDate } from "@/lib/utils/date";
import { markAttendanceSchema, type MarkAttendanceInput } from "@/lib/validations/attendance";
import { FormDialog } from "./form-dialog";

const STATUS_OPTIONS = ATTENDANCE_STATUSES.filter((s) => s !== "leave").map((s) => ({ value: s, label: ATTENDANCE_STATUS_LABELS[s] }));

/** Mark or correct one employee's day. Corrections of an existing record require a reason. */
export function AttendanceMarkDialog({
  open,
  onOpenChange,
  employee,
  date,
  initial,
  isCorrection,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  employee: { id: string; name: string };
  date: string;
  initial: { status: MarkAttendanceInput["status"]; checkIn: string; checkOut: string; notes: string };
  isCorrection: boolean;
}) {
  const router = useRouter();
  const form = useForm<MarkAttendanceInput>({
    resolver: zodResolver(markAttendanceSchema, undefined, { raw: true }),
    defaultValues: { employee: employee.id, date, ...initial, reason: "" },
  });
  const status = useWatch({ control: form.control, name: "status" });
  const worked = status === "present" || status === "half_day";

  useEffect(() => {
    if (open) form.reset({ employee: employee.id, date, ...initial, reason: "" });
  }, [open, employee.id, date, initial, form]);

  const submit = form.handleSubmit(async (values) => {
    try {
      const body = worked ? values : { ...values, checkIn: "", checkOut: "" };
      const result = await api<{ corrected: boolean }>("/api/hr/attendance", { body });
      toast.success(result.corrected ? "Attendance corrected" : "Attendance marked");
      onOpenChange(false);
      router.refresh();
    } catch (error) {
      handleFormError(form, error);
    }
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`${isCorrection ? "Correct" : "Mark"} attendance — ${employee.name}`}
      description={`${formatDate(date)}. Late, early and overtime minutes are calculated from the HR settings.`}
      onSubmit={submit}
      submitting={form.formState.isSubmitting}
      submitLabel={isCorrection ? "Save correction" : "Save"}
    >
      <SelectField control={form.control} name="status" label="Status" options={STATUS_OPTIONS} required />
      {worked && (
        <div className="grid grid-cols-2 gap-4">
          <TextField control={form.control} name="checkIn" label="Check-in (HH:mm)" placeholder="09:30" inputMode="numeric" />
          <TextField control={form.control} name="checkOut" label="Check-out (HH:mm)" placeholder="18:30" inputMode="numeric" />
        </div>
      )}
      <TextareaField control={form.control} name="notes" label="Notes" rows={2} maxLength={500} />
      {isCorrection && (
        <TextareaField
          control={form.control}
          name="reason"
          label="Reason for correction"
          rows={2}
          required
          maxLength={500}
          description="Kept with the record's correction history and in the audit log."
        />
      )}
    </FormDialog>
  );
}
