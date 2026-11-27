"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { CalendarRange, Download, FileSpreadsheet, FileText, Loader2, Sheet as SheetIcon } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { useListView } from "@/components/data-table/list-view";
import { TextareaField } from "@/components/forms/fields";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { FieldGroup } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api, handleFormError } from "@/lib/client/api";

/** CSV / Excel / PDF download of the current list (filters from the URL are passed through). */
export function ExportMenu({ href, label = "Export" }: { href: string; label?: string }) {
  const searchParams = useSearchParams();
  const link = (format: string) => {
    const params = new URLSearchParams(searchParams.toString());
    params.delete("page");
    params.delete("pageSize");
    params.set("format", format);
    return `${href}${href.includes("?") ? "&" : "?"}${params.toString()}`;
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline">
          <Download className="size-4" aria-hidden="true" /> {label}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem asChild>
          <a href={link("xlsx")} download>
            <FileSpreadsheet aria-hidden="true" /> Excel (.xlsx)
          </a>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <a href={link("pdf")} download>
            <FileText aria-hidden="true" /> PDF
          </a>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <a href={link("csv")} download>
            <SheetIcon aria-hidden="true" /> CSV
          </a>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** From/to date inputs bound to `?from=&to=` inside a ListView toolbar. */
export function DateRangeFilter({ label = "Dates" }: { label?: string }) {
  const { params, setParams } = useListView();
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={label}>
      <CalendarRange className="text-muted-foreground hidden size-4 sm:block" aria-hidden="true" />
      <Input type="date" value={from} max={to || undefined} onChange={(e) => setParams({ from: e.target.value || null })} aria-label="From date" className="w-auto" />
      <span className="text-muted-foreground text-sm">to</span>
      <Input type="date" value={to} min={from || undefined} onChange={(e) => setParams({ to: e.target.value || null })} aria-label="To date" className="w-auto" />
    </div>
  );
}

const reasonSchema = z.object({ reason: z.string().trim().min(1, "A reason is required").max(500) });
const noteSchema = z.object({ reason: z.string().trim().max(500) });

/**
 * Confirmation that asks for a reason (cancel, void, reject) or an optional
 * note (approve) and posts it. The body key is `reason` unless `field` is "note".
 */
export function ReasonDialog({
  open,
  onOpenChange,
  title,
  description,
  endpoint,
  confirmLabel,
  destructive = true,
  field = "reason",
  optional = false,
  successMessage,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: React.ReactNode;
  endpoint: string;
  confirmLabel: string;
  destructive?: boolean;
  field?: "reason" | "note";
  optional?: boolean;
  successMessage: string;
}) {
  const router = useRouter();
  const form = useForm<{ reason: string }>({ resolver: zodResolver(optional ? noteSchema : reasonSchema), defaultValues: { reason: "" } });
  const submit = form.handleSubmit(async (values) => {
    try {
      await api(endpoint, { body: { [field]: values.reason } });
      toast.success(successMessage);
      onOpenChange(false);
      form.reset({ reason: "" });
      router.refresh();
    } catch (error) {
      handleFormError(form, error);
    }
  });
  return (
    <Dialog open={open} onOpenChange={(v) => !form.formState.isSubmitting && onOpenChange(v)}>
      <DialogContent>
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
          <FieldGroup>
            <TextareaField control={form.control} name="reason" label={optional ? "Note (optional)" : "Reason"} required={!optional} rows={3} maxLength={500} />
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={form.formState.isSubmitting}>
              Keep as is
            </Button>
            <Button type="submit" variant={destructive ? "destructive" : "default"} disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              {confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
