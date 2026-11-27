"use client";

import { DatabaseZap, Loader2, Undo2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/client/api";
import { ReasonDialog } from "./reason-dialog";

export function ReverseJournalButton({ id, entryNumber }: { id: string; entryNumber: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Undo2 className="size-4" aria-hidden="true" /> Reverse entry
      </Button>
      <ReasonDialog
        open={open}
        onOpenChange={setOpen}
        title={`Reverse ${entryNumber}?`}
        description="A new entry with every debit and credit swapped will be posted today. The original stays on record."
        confirmLabel="Reverse entry"
        placeholder="e.g. Posted to the wrong account"
        onConfirm={async (reason) => {
          const reversal = await api<{ id: string; entryNumber: string }>(`/api/accounts/journals/${id}/reverse`, { body: { reason } });
          toast.success(`Reversed with ${reversal.entryNumber}`);
          router.refresh();
        }}
      />
    </>
  );
}

type SyncCounts = { invoices: number; invoiceReversals: number; payments: number; paymentReversals: number };

/** Posts CRM invoices and payments recorded before the ledger existed. */
export function SyncCrmButton({ variant = "outline" }: { variant?: "outline" | "default" }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [running, setRunning] = useState(false);
  return (
    <>
      <Button variant={variant} onClick={() => setOpen(true)} disabled={running}>
        {running ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <DatabaseZap className="size-4" aria-hidden="true" />}
        Post existing invoices & payments
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Post existing invoices and payments to the ledger?"
        description="Every issued invoice and recorded payment that is not yet in the ledger is posted once (cancelled invoices and voided payments are posted and reversed). Records already posted are skipped, so this is safe to run again."
        confirmLabel="Post to ledger"
        onConfirm={async () => {
          setRunning(true);
          try {
            const counts = await api<SyncCounts>("/api/accounts/journals/sync-crm", { body: {} });
            const total = counts.invoices + counts.payments + counts.invoiceReversals + counts.paymentReversals;
            toast.success(
              total === 0
                ? "Everything was already posted."
                : `Posted ${counts.invoices} invoice(s) and ${counts.payments} payment(s)${
                    counts.invoiceReversals + counts.paymentReversals ? `, with ${counts.invoiceReversals + counts.paymentReversals} reversal(s)` : ""
                  }.`,
            );
            router.refresh();
          } finally {
            setRunning(false);
          }
        }}
      />
    </>
  );
}
