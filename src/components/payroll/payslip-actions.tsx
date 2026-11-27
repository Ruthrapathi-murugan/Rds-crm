"use client";

import { Ban, CheckCircle2, Download, MoreHorizontal, Pencil, RefreshCw, Trash2, Wallet } from "lucide-react";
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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, toastError } from "@/lib/client/api";
import type { PayslipStatus } from "@/lib/constants";
import { formatINR } from "@/lib/utils/money";
import type { PayslipAdjustInput } from "@/lib/validations/payroll";
import { PayslipAdjustSheet } from "./payslip-adjust-sheet";
import { SalaryPaymentSheet } from "./salary-payment-sheet";

export function PayslipActions({
  payslip,
  adjustValues,
  can,
  backHref,
}: {
  payslip: { id: string; status: PayslipStatus; employeeName: string; netPaise: number; duePaise: number; hasPayments: boolean; monthLabel: string };
  adjustValues: PayslipAdjustInput;
  can: { manage: boolean; approve: boolean; pay: boolean };
  backHref: string;
}) {
  const router = useRouter();
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [approveOpen, setApproveOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const draft = payslip.status === "draft";
  const approved = payslip.status === "approved";

  async function recalculate() {
    setBusy(true);
    try {
      const result = await api<{ netPaise: number; warnings: string[] }>(`/api/hr/payroll/${payslip.id}/recalculate`, { body: {} });
      toast.success(`Recalculated · net ${formatINR(result.netPaise)}`);
      for (const w of result.warnings) toast.warning(w);
      router.refresh();
    } catch (error) {
      toastError(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {approved && (
        <Button asChild variant="outline">
          <a href={`/api/hr/payroll/${payslip.id}/pdf`} download>
            <Download className="size-4" aria-hidden="true" /> Payslip PDF
          </a>
        </Button>
      )}
      {approved && can.pay && payslip.duePaise > 0 && (
        <Button onClick={() => setPayOpen(true)}>
          <Wallet className="size-4" aria-hidden="true" /> Record payment
        </Button>
      )}
      {draft && can.approve && (
        <Button onClick={() => setApproveOpen(true)}>
          <CheckCircle2 className="size-4" aria-hidden="true" /> Approve
        </Button>
      )}
      {draft && can.manage && (
        <Button variant="outline" onClick={() => setAdjustOpen(true)}>
          <Pencil className="size-4" aria-hidden="true" /> Adjust
        </Button>
      )}
      {((draft && can.manage) || (approved && can.approve && !payslip.hasPayments)) && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon" aria-label="More actions" disabled={busy}>
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {draft && can.manage && (
              <>
                <DropdownMenuItem onSelect={recalculate}>
                  <RefreshCw aria-hidden="true" /> Recalculate from attendance
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={() => setDeleteOpen(true)}>
                  <Trash2 aria-hidden="true" /> Delete draft
                </DropdownMenuItem>
              </>
            )}
            {approved && can.approve && !payslip.hasPayments && (
              <DropdownMenuItem variant="destructive" onSelect={() => setCancelOpen(true)}>
                <Ban aria-hidden="true" /> Cancel payslip
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      {can.manage && draft && (
        <PayslipAdjustSheet open={adjustOpen} onOpenChange={setAdjustOpen} payslipId={payslip.id} initialValues={adjustValues} />
      )}
      {can.pay && approved && (
        <SalaryPaymentSheet open={payOpen} onOpenChange={setPayOpen} payslipId={payslip.id} employeeName={payslip.employeeName} duePaise={payslip.duePaise} />
      )}
      <ConfirmDialog
        open={approveOpen}
        onOpenChange={setApproveOpen}
        title={`Approve ${payslip.employeeName}'s ${payslip.monthLabel} salary?`}
        description={`Net salary ${formatINR(payslip.netPaise)}. The salary expense is posted to the ledger and any advance deductions are recovered.`}
        confirmLabel="Approve"
        onConfirm={async () => {
          await api(`/api/hr/payroll/${payslip.id}/approve`, { body: {} });
          toast.success("Payslip approved");
          router.refresh();
        }}
      />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete this draft payslip?"
        description="It can be generated again for this month."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          await api(`/api/hr/payroll/${payslip.id}`, { method: "DELETE" });
          toast.success("Draft deleted");
          router.push(backHref);
          router.refresh();
        }}
      />
      <ConfirmDialog
        open={cancelOpen}
        onOpenChange={(value) => {
          setCancelOpen(value);
          if (!value) setReason("");
        }}
        title="Cancel this approved payslip?"
        description="The ledger entry is reversed and advance deductions are returned. The month can then be generated again for this employee."
        confirmLabel="Cancel payslip"
        destructive
        onConfirm={async () => {
          if (!reason.trim()) throw new Error("Enter a reason for cancelling.");
          await api(`/api/hr/payroll/${payslip.id}/cancel`, { body: { reason } });
          toast.success("Payslip cancelled");
          router.refresh();
        }}
      >
        <div className="flex flex-col gap-2">
          <Label htmlFor="cancel-reason">Reason</Label>
          <Textarea id="cancel-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} />
        </div>
      </ConfirmDialog>
    </>
  );
}
