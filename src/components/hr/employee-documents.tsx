"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { FileText, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { SelectField, TextField } from "@/components/forms/fields";
import { FileUploadField } from "@/components/forms/file-upload-field";
import { Button } from "@/components/ui/button";
import { api, handleFormError } from "@/lib/client/api";
import { EMPLOYEE_DOCUMENT_TYPE_LABELS, EMPLOYEE_DOCUMENT_TYPES, optionsOf } from "@/lib/constants";
import { formatDate } from "@/lib/utils/date";
import { employeeDocumentSchema, type EmployeeDocumentInput } from "@/lib/validations/employee";
import type { EmployeeDocumentDto } from "@/services/hr/employee.service";
import { FormDialog } from "./form-dialog";

export function EmployeeDocuments({
  employeeId,
  documents,
  canWrite,
}: {
  employeeId: string;
  documents: EmployeeDocumentDto[];
  canWrite: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState<EmployeeDocumentDto | null>(null);
  const form = useForm<EmployeeDocumentInput>({
    resolver: zodResolver(employeeDocumentSchema, undefined, { raw: true }),
    defaultValues: { type: "id_proof", name: "", file: "" },
  });

  const submit = form.handleSubmit(async (values) => {
    try {
      await api(`/api/hr/employees/${employeeId}/documents`, { body: values });
      toast.success("Document uploaded");
      setOpen(false);
      router.refresh();
    } catch (error) {
      handleFormError(form, error);
    }
  });

  return (
    <div className="flex flex-col gap-3">
      {documents.length === 0 ? (
        <p className="text-muted-foreground text-sm">No documents uploaded.</p>
      ) : (
        <ul className="flex flex-col divide-y">
          {documents.map((doc) => (
            <li key={doc.id} className="flex items-center gap-3 py-2.5">
              <FileText className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
              <div className="flex min-w-0 flex-1 flex-col">
                {doc.file ? (
                  <a
                    href={`/api/files/${doc.file.id}?inline=1`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:text-primary truncate text-sm font-medium"
                  >
                    {doc.name}
                  </a>
                ) : (
                  <span className="truncate text-sm font-medium">{doc.name}</span>
                )}
                <span className="text-muted-foreground truncate text-xs">
                  {doc.typeLabel} · {formatDate(doc.uploadedAt)}
                  {doc.uploadedByName ? ` · ${doc.uploadedByName}` : ""}
                </span>
              </div>
              {canWrite && (
                <Button variant="ghost" size="icon-sm" aria-label={`Remove ${doc.name}`} onClick={() => setRemoving(doc)}>
                  <Trash2 className="size-4" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canWrite && (
        <Button
          variant="outline"
          size="sm"
          className="w-fit"
          onClick={() => {
            form.reset({ type: "id_proof", name: "", file: "" });
            setOpen(true);
          }}
        >
          <Plus className="size-4" aria-hidden="true" /> Upload document
        </Button>
      )}

      <FormDialog open={open} onOpenChange={setOpen} title="Upload document" onSubmit={submit} submitting={form.formState.isSubmitting} submitLabel="Upload">
        <SelectField control={form.control} name="type" label="Document type" options={optionsOf(EMPLOYEE_DOCUMENT_TYPES, EMPLOYEE_DOCUMENT_TYPE_LABELS)} required />
        <TextField control={form.control} name="name" label="Name" required placeholder="e.g. Aadhaar card (front and back)" />
        <FileUploadField control={form.control} name="file" label="File" category="employee_document" />
      </FormDialog>

      <ConfirmDialog
        open={Boolean(removing)}
        onOpenChange={(value) => !value && setRemoving(null)}
        title={`Remove ${removing?.name ?? "document"}?`}
        description="The document is removed from this employee's record."
        confirmLabel="Remove"
        destructive
        onConfirm={async () => {
          if (!removing) return;
          await api(`/api/hr/employees/${employeeId}/documents/${removing.id}`, { method: "DELETE" });
          toast.success("Document removed");
          setRemoving(null);
          router.refresh();
        }}
      />
    </div>
  );
}
