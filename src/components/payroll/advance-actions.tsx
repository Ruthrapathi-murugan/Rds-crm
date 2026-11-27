"use client";

import { Ban, ClipboardCheck, ExternalLink, HandCoins, MoreHorizontal, Plus, Undo2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { api } from "@/lib/client/api";
import type { AdvanceStatus } from "@/lib/constants";
import {
  AdvanceDisburseSheet,
  AdvanceRepaySheet,
  AdvanceRequestSheet,
  AdvanceReviewSheet,
  type AdvanceForSheets,
} from "./advance-sheets";

export function NewAdvanceButton({ canChooseEmployee, selfLinked }: { canChooseEmployee: boolean; selfLinked: boolean }) {
  const [open, setOpen] = useState(false);
  if (!canChooseEmployee && !selfLinked) return null;
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus className="size-4" aria-hidden="true" /> Request advance
      </Button>
      <AdvanceRequestSheet open={open} onOpenChange={setOpen} canChooseEmployee={canChooseEmployee} selfLinked={selfLinked} />
    </>
  );
}

/** Actions on one advance, shown as a menu in lists and on the detail page. */
export function AdvanceActions({
  advance,
  status,
  can,
  showOpen = true,
  trigger = "icon",
}: {
  advance: AdvanceForSheets;
  status: AdvanceStatus;
  can: { review: boolean; pay: boolean; cancel: boolean };
  showOpen?: boolean;
  trigger?: "icon" | "button";
}) {
  const router = useRouter();
  const [review, setReview] = useState(false);
  const [disburse, setDisburse] = useState(false);
  const [repay, setRepay] = useState(false);
  const [cancel, setCancel] = useState(false);

  const items = {
    review: can.review && status === "requested",
    disburse: can.pay && status === "approved",
    repay: can.pay && status === "disbursed" && advance.outstandingPaise > 0,
    cancel: can.cancel && (status === "requested" || (status === "approved" && can.review)),
  };
  const anyAction = items.review || items.disburse || items.repay || items.cancel;
  if (!showOpen && !anyAction) return null;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          {trigger === "icon" ? (
            <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${advance.advanceNumber}`}>
              <MoreHorizontal className="size-4" />
            </Button>
          ) : (
            <Button variant="outline">
              Actions <MoreHorizontal className="size-4" aria-hidden="true" />
            </Button>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {showOpen && (
            <DropdownMenuItem asChild>
              <Link href={`/accounts/advances/${advance.id}`}>
                <ExternalLink aria-hidden="true" /> Open
              </Link>
            </DropdownMenuItem>
          )}
          {items.review && (
            <DropdownMenuItem onSelect={() => setReview(true)}>
              <ClipboardCheck aria-hidden="true" /> Approve / reject
            </DropdownMenuItem>
          )}
          {items.disburse && (
            <DropdownMenuItem onSelect={() => setDisburse(true)}>
              <HandCoins aria-hidden="true" /> Pay out advance
            </DropdownMenuItem>
          )}
          {items.repay && (
            <DropdownMenuItem onSelect={() => setRepay(true)}>
              <Undo2 aria-hidden="true" /> Record direct repayment
            </DropdownMenuItem>
          )}
          {items.cancel && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => setCancel(true)}>
                <Ban aria-hidden="true" /> Cancel request
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {items.review && <AdvanceReviewSheet open={review} onOpenChange={setReview} advance={advance} />}
      {items.disburse && <AdvanceDisburseSheet open={disburse} onOpenChange={setDisburse} advance={advance} />}
      {items.repay && <AdvanceRepaySheet open={repay} onOpenChange={setRepay} advance={advance} />}
      <ConfirmDialog
        open={cancel}
        onOpenChange={setCancel}
        title={`Cancel ${advance.advanceNumber}?`}
        description="The request is kept for the record but will not be paid or recovered."
        confirmLabel="Cancel request"
        destructive
        onConfirm={async () => {
          await api(`/api/hr/advances/${advance.id}/cancel`, { body: {} });
          toast.success("Advance cancelled");
          router.refresh();
        }}
      />
    </>
  );
}
