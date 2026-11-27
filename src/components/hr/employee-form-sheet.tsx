"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useFieldArray, useForm, type Control } from "react-hook-form";
import { toast } from "sonner";
import { ComboboxField } from "@/components/forms/combobox-field";
import { DateField, MoneyField, SelectField, TextareaField, TextField } from "@/components/forms/fields";
import { FileUploadField, type UploadedFile } from "@/components/forms/file-upload-field";
import { FormSheet } from "@/components/forms/form-sheet";
import { Button } from "@/components/ui/button";
import { FieldGroup, FieldLegend, FieldSeparator, FieldSet } from "@/components/ui/field";
import { useOptions } from "@/hooks/use-options";
import { api, handleFormError } from "@/lib/client/api";
import {
  EMPLOYMENT_STATUS_LABELS,
  EMPLOYMENT_TYPE_LABELS,
  EMPLOYMENT_TYPES,
  INDIAN_STATE_NAMES,
  WORKING_EMPLOYMENT_STATUSES,
  optionsOf,
} from "@/lib/constants";
import { employeeFormSchema, type EmployeeFormInput } from "@/lib/validations/employee";
import { EMPTY_EMPLOYEE } from "./employee-form-values";

function ComponentList({
  control,
  name,
  title,
  addLabel,
}: {
  control: Control<EmployeeFormInput>;
  name: "salary.allowances" | "salary.deductions";
  title: string;
  addLabel: string;
}) {
  const { fields, append, remove } = useFieldArray({ control, name });
  return (
    <div className="flex flex-col gap-2 sm:col-span-2">
      <p className="text-sm font-medium">{title}</p>
      {fields.length === 0 && <p className="text-muted-foreground text-xs">None.</p>}
      {fields.map((field, index) => (
        <div key={field.id} className="grid grid-cols-[1fr_9rem_auto] items-start gap-2">
          <TextField control={control} name={`${name}.${index}.name`} label="Name" placeholder="e.g. HRA" />
          <MoneyField control={control} name={`${name}.${index}.amount`} label="Monthly" />
          <Button type="button" variant="ghost" size="icon" className="mt-6" aria-label="Remove" onClick={() => remove(index)}>
            <Trash2 className="size-4" />
          </Button>
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" className="w-fit" onClick={() => append({ name: "", amount: "" })}>
        <Plus className="size-4" aria-hidden="true" /> {addLabel}
      </Button>
    </div>
  );
}

export function EmployeeFormSheet({
  open,
  onOpenChange,
  employeeId,
  initialValues,
  initialPhoto,
  canEditSalary,
  departments = [],
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Present when editing. */
  employeeId?: string;
  initialValues?: EmployeeFormInput;
  initialPhoto?: UploadedFile | null;
  /** payroll:manage — shows the salary section. */
  canEditSalary: boolean;
  departments?: string[];
}) {
  const router = useRouter();
  const { options: users } = useOptions(open ? "/api/users/options" : null);
  const form = useForm<EmployeeFormInput>({
    resolver: zodResolver(employeeFormSchema, undefined, { raw: true }),
    defaultValues: initialValues ?? EMPTY_EMPLOYEE,
  });

  useEffect(() => {
    if (open) form.reset(initialValues ?? EMPTY_EMPLOYEE);
  }, [open, initialValues, form]);

  const onSubmit = form.handleSubmit(async (values) => {
    const body = canEditSalary ? values : { ...values, salary: undefined };
    try {
      if (employeeId) {
        await api(`/api/hr/employees/${employeeId}`, { method: "PUT", body });
        toast.success("Employee updated");
      } else {
        const created = await api<{ id: string; employeeCode: string }>("/api/hr/employees", { body });
        toast.success(`Employee ${created.employeeCode} added`, {
          action: { label: "Open", onClick: () => router.push(`/accounts/employees/${created.id}`) },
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
      title={employeeId ? "Edit employee" : "Add employee"}
      description={employeeId ? "Update the employee's details." : "The employee ID is assigned automatically."}
      onSubmit={onSubmit}
      submitting={form.formState.isSubmitting}
      submitLabel={employeeId ? "Save changes" : "Add employee"}
      wide
    >
      <FieldGroup>
        <FieldSet>
          <FieldLegend>Personal details</FieldLegend>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField control={form.control} name="fullName" label="Full name" required autoComplete="off" />
            <TextField control={form.control} name="mobile" label="Mobile" type="tel" inputMode="tel" required />
            <TextField control={form.control} name="email" label="Email" type="email" />
            <DateField control={form.control} name="dateOfBirth" label="Date of birth" />
            <TextField control={form.control} name="pan" label="PAN" maxLength={10} />
            <FileUploadField
              control={form.control}
              name="photo"
              label="Profile photo"
              category="employee_photo"
              accept="image/png,image/jpeg,image/webp"
              initialFiles={initialPhoto ? [initialPhoto] : []}
            />
            <TextareaField control={form.control} name="address" label="Address" rows={2} className="sm:col-span-2" />
            <TextField control={form.control} name="city" label="City" />
            <SelectField
              control={form.control}
              name="state"
              label="State"
              options={INDIAN_STATE_NAMES.map((s) => ({ value: s, label: s }))}
              noneLabel="Not set"
            />
            <TextField control={form.control} name="pincode" label="PIN code" inputMode="numeric" maxLength={10} />
          </div>
        </FieldSet>
        <FieldSeparator />
        <FieldSet>
          <FieldLegend>Job</FieldLegend>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField control={form.control} name="designation" label="Designation" required placeholder="e.g. Web Developer" />
            <ComboboxField
              control={form.control}
              name="department"
              label="Department"
              required
              options={departments.map((d) => ({ value: d, label: d }))}
              placeholder="Choose or type a department"
              searchPlaceholder="Type a department…"
              customOption={(q) => (q.trim() ? { value: q.trim(), label: q.trim(), description: "New department" } : null)}
            />
            <SelectField control={form.control} name="employmentType" label="Employment type" options={optionsOf(EMPLOYMENT_TYPES, EMPLOYMENT_TYPE_LABELS)} required />
            <SelectField
              control={form.control}
              name="status"
              label="Status"
              options={optionsOf(WORKING_EMPLOYMENT_STATUSES, EMPLOYMENT_STATUS_LABELS)}
              description="Use “Deactivate” on the employee page when someone leaves."
              required
            />
            <DateField control={form.control} name="joiningDate" label="Joining date" required />
            <ComboboxField
              control={form.control}
              name="user"
              label="CRM login"
              options={users}
              placeholder="Not linked"
              searchPlaceholder="Search users…"
              description="Linking lets the employee check in and see their own leave and payslips."
            />
          </div>
        </FieldSet>
        {canEditSalary && (
          <>
            <FieldSeparator />
            <FieldSet>
              <FieldLegend>Monthly salary</FieldLegend>
              <div className="grid gap-4 sm:grid-cols-2">
                <MoneyField control={form.control} name="salary.basic" label="Basic salary" />
                <DateField
                  control={form.control}
                  name="salary.effectiveFrom"
                  label="Effective from"
                  description={employeeId ? "Defaults to today. Earlier versions are kept." : "Defaults to the joining date."}
                />
                <ComponentList control={form.control} name="salary.allowances" title="Allowances" addLabel="Add allowance" />
                <ComponentList control={form.control} name="salary.deductions" title="Fixed monthly deductions (PF, ESI, PT…)" addLabel="Add deduction" />
              </div>
            </FieldSet>
          </>
        )}
        <FieldSeparator />
        <FieldSet>
          <FieldLegend>Bank details</FieldLegend>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField control={form.control} name="bankDetails.accountHolderName" label="Account holder" />
            <TextField control={form.control} name="bankDetails.bankName" label="Bank" />
            <TextField control={form.control} name="bankDetails.accountNumber" label="Account number" inputMode="numeric" />
            <TextField control={form.control} name="bankDetails.ifsc" label="IFSC" maxLength={11} />
            <TextField control={form.control} name="bankDetails.branch" label="Branch" />
            <TextField control={form.control} name="bankDetails.upiId" label="UPI ID" />
          </div>
        </FieldSet>
        <FieldSeparator />
        <FieldSet>
          <FieldLegend>Emergency contact</FieldLegend>
          <div className="grid gap-4 sm:grid-cols-3">
            <TextField control={form.control} name="emergencyContact.name" label="Name" />
            <TextField control={form.control} name="emergencyContact.relationship" label="Relationship" />
            <TextField control={form.control} name="emergencyContact.phone" label="Phone" type="tel" inputMode="tel" />
          </div>
        </FieldSet>
        <TextareaField control={form.control} name="notes" label="Notes" rows={3} maxLength={2000} />
      </FieldGroup>
    </FormSheet>
  );
}
