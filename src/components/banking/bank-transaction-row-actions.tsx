"use client";

import { Ban, MoreHorizontal } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { api } from "@/lib/client/api";
import { formatINR } from "@/lib/utils/money";
import { ReasonDialog } from "./reason-dialog";

export function BankTransactionRowActions({ id, number, amountPaise }: { id: string; number: string; amountPaise: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${number}`}>
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem variant="destructive" onSelect={() => setOpen(true)}>
            <Ban aria-hidden="true" /> Void transaction
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ReasonDialog
        open={open}
        onOpenChange={setOpen}
        title={`Void ${number}?`}
        description={`${formatINR(amountPaise)} will be reversed in the ledger with an opposite entry. The transaction stays on record, marked as void.`}
        confirmLabel="Void transaction"
        placeholder="e.g. Entered twice"
        onConfirm={async (reason) => {
          await api(`/api/accounts/bank-transactions/${id}/void`, { body: { reason } });
          toast.success(`${number} voided`);
          router.refresh();
        }}
      />
    </>
  );
}
