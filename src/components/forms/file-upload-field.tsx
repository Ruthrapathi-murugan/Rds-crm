"use client";

import { FileText, ImageIcon, Loader2, Paperclip, X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Controller, type Control, type FieldPath, type FieldValues } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import type { FileCategory } from "@/lib/constants";
import { cn } from "@/lib/utils";

export type UploadedFile = { id: string; filename: string; contentType?: string; size?: number };

const MAX_BYTES = 4 * 1024 * 1024;

/** Uploads one file to /api/files and returns its stored details. */
export async function uploadFileToServer(file: File, category: FileCategory): Promise<UploadedFile> {
  if (file.size > MAX_BYTES) throw new Error("Files must be 4 MB or smaller.");
  const body = new FormData();
  body.set("file", file);
  body.set("category", category);
  const response = await fetch("/api/files", { method: "POST", body, credentials: "same-origin" });
  const json = (await response.json().catch(() => null)) as { data?: UploadedFile; error?: { message?: string } } | null;
  if (!response.ok || !json?.data) throw new Error(json?.error?.message ?? "Upload failed. Please try again.");
  return json.data;
}

function formatSize(bytes?: number) {
  if (!bytes) return "";
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * File picker bound to a form field holding uploaded file ids: a string
 * (single) or string[] (`multiple`). Files upload as soon as they are
 * chosen; the record links them when the form is saved. Pass
 * `initialFiles` so existing attachments show their names.
 */
export function FileUploadField<T extends FieldValues>({
  control,
  name,
  label,
  description,
  category,
  multiple = false,
  accept = "application/pdf,image/png,image/jpeg,image/webp",
  initialFiles = [],
  disabled,
  className,
}: {
  control: Control<T>;
  name: FieldPath<T>;
  label: string;
  description?: React.ReactNode;
  category: FileCategory;
  multiple?: boolean;
  accept?: string;
  initialFiles?: readonly UploadedFile[];
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [known, setKnown] = useState<UploadedFile[]>([...initialFiles]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => {
        const ids: string[] = multiple ? ((field.value as string[] | undefined) ?? []) : field.value ? [String(field.value)] : [];
        const files = ids.map((fid) => known.find((f) => f.id === fid) ?? { id: fid, filename: "Attached file" });

        async function onPick(list: FileList | null) {
          if (!list?.length) return;
          setError(null);
          setUploading(true);
          try {
            const picked = multiple ? Array.from(list) : [list[0]];
            const uploaded: UploadedFile[] = [];
            for (const file of picked) uploaded.push(await uploadFileToServer(file, category));
            setKnown((prev) => [...prev, ...uploaded]);
            field.onChange(multiple ? [...ids, ...uploaded.map((u) => u.id)] : uploaded[0].id);
          } catch (e) {
            setError(e instanceof Error ? e.message : "Upload failed.");
          } finally {
            setUploading(false);
            if (input.current) input.current.value = "";
          }
        }

        return (
          <Field data-invalid={fieldState.invalid || Boolean(error)} className={className}>
            <FieldLabel htmlFor={id}>{label}</FieldLabel>
            {files.length > 0 && (
              <ul className="flex flex-col gap-1.5">
                {files.map((file) => {
                  const image = file.contentType?.startsWith("image/");
                  const Icon = image ? ImageIcon : FileText;
                  return (
                    <li key={file.id} className="bg-muted/40 flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
                      <Icon className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
                      <a
                        href={`/api/files/${file.id}?inline=1`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="hover:text-primary min-w-0 flex-1 truncate"
                      >
                        {file.filename}
                      </a>
                      <span className="text-muted-foreground text-xs">{formatSize(file.size)}</span>
                      {!disabled && (
                        <button
                          type="button"
                          className="text-muted-foreground hover:text-foreground rounded p-0.5"
                          aria-label={`Remove ${file.filename}`}
                          onClick={() => field.onChange(multiple ? ids.filter((x) => x !== file.id) : "")}
                        >
                          <X className="size-3.5" />
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {(multiple || files.length === 0) && (
              <div className={cn("flex items-center gap-2")}>
                <input
                  ref={input}
                  id={id}
                  type="file"
                  accept={accept}
                  multiple={multiple}
                  className="sr-only"
                  disabled={disabled || uploading}
                  onChange={(e) => onPick(e.target.files)}
                />
                <Button type="button" variant="outline" size="sm" disabled={disabled || uploading} onClick={() => input.current?.click()}>
                  {uploading ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Paperclip className="size-4" aria-hidden="true" />}
                  {uploading ? "Uploading…" : files.length ? "Add another file" : "Choose file"}
                </Button>
                <span className="text-muted-foreground text-xs">PDF or image, up to 4 MB</span>
              </div>
            )}
            {description && <FieldDescription>{description}</FieldDescription>}
            <FieldError errors={[fieldState.error, error ? { message: error } : undefined]} />
          </Field>
        );
      }}
    />
  );
}

/** Read-only list of attachments for detail pages. */
export function AttachmentList({ files, emptyText = "No attachments." }: { files: readonly UploadedFile[]; emptyText?: string }) {
  if (files.length === 0) return <p className="text-muted-foreground text-sm">{emptyText}</p>;
  return (
    <ul className="flex flex-col gap-1.5">
      {files.map((file) => (
        <li key={file.id}>
          <a
            href={`/api/files/${file.id}?inline=1`}
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-primary bg-muted/30 flex items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors"
          >
            <Paperclip className="text-muted-foreground size-4" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">{file.filename}</span>
            <span className="text-muted-foreground text-xs">{formatSize(file.size)}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}
