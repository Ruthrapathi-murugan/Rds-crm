"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { BellRing, Loader2 } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { TextareaField, TextField } from "@/components/forms/fields";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FieldGroup } from "@/components/ui/field";
import { handleFormError, api } from "@/lib/client/api";
import { formatDate } from "@/lib/utils/date";
import { formatINR } from "@/lib/utils/money";
import { emailDocumentSchema } from "@/lib/validations/finance";

type Values = { to: string; message?: string };

/**
 * Payment reminder: emails the invoice PDF with a reminder message through
 * the existing invoice email endpoint (same rate limits and audit trail).
 */
export function InvoiceReminderButton({
  invoice,
}: {
  invoice: { id: string; invoiceNumber: string; customerName: string; customerEmail: string; balancePaise: number; dueDate: string; daysOverdue: number };
}) {
  const [open, setOpen] = useState(false);
  const message = () =>
    `Dear ${invoice.customerName},\n\nThis is a friendly reminder that invoice ${invoice.invoiceNumber} ${
      invoice.daysOverdue > 0 ? `was due on ${formatDate(invoice.dueDate)} (${invoice.daysOverdue} days ago)` : `is due on ${formatDate(invoice.dueDate)}`
    }. The balance outstanding is ${formatINR(invoice.balancePaise)}.\n\nPlease arrange the payment at the earliest. If you have already paid, kindly ignore this message and share the payment reference.`;
  const form = useForm<Values>({
    resolver: zodResolver(emailDocumentSchema, undefined, { raw: true }),
    defaultValues: { to: invoice.customerEmail, message: message() },
  });

  const submit = form.handleSubmit(async (values) => {
    try {
      await api(`/api/invoices/${invoice.id}/email`, { body: values });
      toast.success(`Reminder sent to ${values.to}`);
      setOpen(false);
    } catch (error) {
      handleFormError(form, error);
    }
  });

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          form.reset({ to: invoice.customerEmail, message: message() });
          setOpen(true);
        }}
      >
        <BellRing className="size-4" aria-hidden="true" /> Remind
      </Button>
      <Dialog open={open} onOpenChange={(o) => !form.formState.isSubmitting && setOpen(o)}>
        <DialogContent className="sm:max-w-lg">
          <form onSubmit={submit} noValidate className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>Send payment reminder</DialogTitle>
              <DialogDescription>
                {invoice.invoiceNumber} · {invoice.customerName} · balance {formatINR(invoice.balancePaise)}. The invoice PDF is attached.
              </DialogDescription>
            </DialogHeader>
            <FieldGroup>
              <TextField control={form.control} name="to" label="Send to" type="email" required />
              <TextareaField control={form.control} name="message" label="Message" rows={7} maxLength={2000} />
            </FieldGroup>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={form.formState.isSubmitting}>
                Cancel
              </Button>
              <Button type="submit" disabled={form.formState.isSubmitting}>
                {form.formState.isSubmitting && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                Send reminder
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
