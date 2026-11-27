"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Pencil, UserCheck, UserX } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { DateField, SelectField, TextareaField } from "@/components/forms/fields";
import type { UploadedFile } from "@/components/forms/file-upload-field";
import { Button } from "@/components/ui/button";
import { api, handleFormError } from "@/lib/client/api";
import { employeeStatusSchema, type EmployeeFormInput, type EmployeeStatusInput } from "@/lib/validations/employee";
import { EmployeeFormSheet } from "./employee-form-sheet";
import { FormDialog } from "./form-dialog";

export function EmployeeDetailActions({
  employee,
  formValues,
  photo,
  departments,
  canWrite,
  canEditSalary,
}: {
  employee: { id: string; fullName: string; isActive: boolean };
  formValues: EmployeeFormInput;
  photo: UploadedFile | null;
  departments: string[];
  canWrite: boolean;
  canEditSalary: boolean;
}) {
  const router = useRouter();
  const [editOpen, setEditOpen] = useState(false);
  const [deactivateOpen, setDeactivateOpen] = useState(false);
  const [reactivateOpen, setReactivateOpen] = useState(false);
  const form = useForm<EmployeeStatusInput>({
    resolver: zodResolver(employeeStatusSchema, undefined, { raw: true }),
    defaultValues: { action: "deactivate", status: "resigned", exitDate: "", reason: "" },
  });

  if (!canWrite) return null;

  const deactivate = form.handleSubmit(async (values) => {
    try {
      await api(`/api/hr/employees/${employee.id}/status`, { body: values });
      toast.success(`${employee.fullName} deactivated`);
      setDeactivateOpen(false);
      router.refresh();
    } catch (error) {
      handleFormError(form, error);
    }
  });

  return (
    <>
      <Button variant="outline" onClick={() => setEditOpen(true)}>
        <Pencil className="size-4" aria-hidden="true" /> Edit
      </Button>
      {employee.isActive ? (
        <Button
          variant="outline"
          className="text-destructive hover:text-destructive"
          onClick={() => {
            form.reset({ action: "deactivate", status: "resigned", exitDate: "", reason: "" });
            setDeactivateOpen(true);
          }}
        >
          <UserX className="size-4" aria-hidden="true" /> Deactivate
        </Button>
      ) : (
        <Button variant="outline" onClick={() => setReactivateOpen(true)}>
          <UserCheck className="size-4" aria-hidden="true" /> Reactivate
        </Button>
      )}

      <EmployeeFormSheet
        open={editOpen}
        onOpenChange={setEditOpen}
        employeeId={employee.id}
        initialValues={formValues}
        initialPhoto={photo}
        canEditSalary={canEditSalary}
        departments={departments}
      />

      <FormDialog
        open={deactivateOpen}
        onOpenChange={setDeactivateOpen}
        title={`Deactivate ${employee.fullName}?`}
        description="They leave the payroll and attendance register after the exit date. Their records, payslips and documents are kept."
        onSubmit={deactivate}
        submitting={form.formState.isSubmitting}
        submitLabel="Deactivate"
        destructive
      >
        <SelectField
          control={form.control}
          name="status"
          label="Reason for leaving"
          options={[
            { value: "resigned", label: "Resigned" },
            { value: "terminated", label: "Terminated" },
          ]}
          required
        />
        <DateField control={form.control} name="exitDate" label="Last working day" required />
        <TextareaField control={form.control} name="reason" label="Notes" rows={3} required maxLength={500} />
      </FormDialog>

      <ConfirmDialog
        open={reactivateOpen}
        onOpenChange={setReactivateOpen}
        title={`Reactivate ${employee.fullName}?`}
        description="The employee returns to the active list, attendance register and payroll."
        confirmLabel="Reactivate"
        onConfirm={async () => {
          await api(`/api/hr/employees/${employee.id}/status`, { body: { action: "reactivate" } });
          toast.success(`${employee.fullName} reactivated`);
          router.refresh();
        }}
      />
    </>
  );
}
