"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Check, MoreHorizontal, Undo2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { TextareaField } from "@/components/forms/fields";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { api, handleFormError } from "@/lib/client/api";
import type { LeaveStatus } from "@/lib/constants";
import { leaveReviewSchema, type LeaveReviewInput } from "@/lib/validations/leave";
import { FormDialog } from "./form-dialog";

export function LeaveRowActions({
  leave,
  canApprove,
}: {
  leave: { id: string; employeeName: string; status: LeaveStatus; isOwn: boolean; days: number; period: string };
  canApprove: boolean;
}) {
  const router = useRouter();
  const [decision, setDecision] = useState<"approve" | "reject" | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const form = useForm<LeaveReviewInput>({
    resolver: zodResolver(leaveReviewSchema, undefined, { raw: true }),
    defaultValues: { decision: "approve", note: "" },
  });

  const canReview = canApprove && leave.status === "pending" && !leave.isOwn;
  const canCancel = (leave.status === "pending" && (leave.isOwn || canApprove)) || (leave.status === "approved" && canApprove);
  if (!canReview && !canCancel) return null;

  function open(next: "approve" | "reject") {
    form.reset({ decision: next, note: "" });
    setDecision(next);
  }

  const submit = form.handleSubmit(async (values) => {
    try {
      const result = await api<{ status: string; attendanceDays: number }>(`/api/hr/leave/${leave.id}/review`, { body: values });
      toast.success(result.status === "approved" ? `Approved — ${result.attendanceDays} day(s) marked on attendance` : "Leave request rejected");
      setDecision(null);
      router.refresh();
    } catch (error) {
      handleFormError(form, error);
    }
  });

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${leave.employeeName}'s leave`}>
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {canReview && (
            <>
              <DropdownMenuItem onSelect={() => open("approve")}>
                <Check aria-hidden="true" /> Approve
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => open("reject")} variant="destructive">
                <X aria-hidden="true" /> Reject
              </DropdownMenuItem>
            </>
          )}
          {canCancel && (
            <DropdownMenuItem onSelect={() => setCancelOpen(true)}>
              <Undo2 aria-hidden="true" /> Cancel request
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <FormDialog
        open={decision !== null}
        onOpenChange={(value) => !value && setDecision(null)}
        title={`${decision === "approve" ? "Approve" : "Reject"} leave for ${leave.employeeName}?`}
        description={`${leave.days} day(s), ${leave.period}.${decision === "approve" ? " Each working day is marked as leave on the attendance register." : ""}`}
        onSubmit={submit}
        submitting={form.formState.isSubmitting}
        submitLabel={decision === "approve" ? "Approve" : "Reject"}
        destructive={decision === "reject"}
      >
        <TextareaField
          control={form.control}
          name="note"
          label={decision === "reject" ? "Reason" : "Note (optional)"}
          rows={3}
          required={decision === "reject"}
          maxLength={500}
        />
      </FormDialog>

      <ConfirmDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title="Cancel this leave request?"
        description={
          leave.status === "approved"
            ? "The leave days are removed from the attendance register. Mark attendance for those days afterwards if needed."
            : "The request is withdrawn."
        }
        confirmLabel="Cancel request"
        destructive
        onConfirm={async () => {
          await api(`/api/hr/leave/${leave.id}/cancel`, { body: {} });
          toast.success("Leave request cancelled");
          router.refresh();
        }}
      />
    </>
  );
}
