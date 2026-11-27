"use client";

import { CheckCheck, Download, Loader2, Sparkles, Wallet } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { api } from "@/lib/client/api";
import { PayMonthSheet } from "./salary-payment-sheet";

type GenerationResult = {
  created: number;
  existing: number;
  skipped: { name: string; reason: string }[];
  warnings: { name: string; warning: string }[];
};

/** Header actions for a payroll month: generate, approve all, pay all, export. */
export function PayrollMonthActions({
  month,
  monthLabel,
  draftCount,
  pendingPaise,
  can,
}: {
  month: string;
  monthLabel: string;
  draftCount: number;
  pendingPaise: number;
  can: { manage: boolean; approve: boolean; pay: boolean };
}) {
  const router = useRouter();
  const [generating, setGenerating] = useState(false);
  const [payOpen, setPayOpen] = useState(false);

  async function generate() {
    setGenerating(true);
    try {
      const result = await api<GenerationResult>("/api/hr/payroll/generate", { body: { month } });
      if (result.created) toast.success(`Generated ${result.created} draft payslip${result.created === 1 ? "" : "s"} for ${monthLabel}`);
      else toast.info(result.existing ? "Every employee already has a payslip for this month." : "No employees to pay for this month.");
      if (result.skipped.length) {
        toast.warning(`Skipped ${result.skipped.length}: ${result.skipped.map((s) => `${s.name} (${s.reason.toLowerCase()})`).join(", ")}`, { duration: 10_000 });
      }
      for (const w of result.warnings) toast.warning(`${w.name}: ${w.warning}`);
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not generate payroll.");
    } finally {
      setGenerating(false);
    }
  }

  async function approveAll() {
    const result = await api<{ approved: number; failed: { name: string; error: string }[] }>("/api/hr/payroll/approve-month", { body: { month } });
    if (result.approved) toast.success(`Approved ${result.approved} payslip${result.approved === 1 ? "" : "s"}`);
    for (const f of result.failed) toast.error(`${f.name}: ${f.error}`);
    router.refresh();
  }

  const exportHref = (format: string) => `/api/hr/payroll/export?month=${month}&format=${format}`;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline">
            <Download className="size-4" aria-hidden="true" /> Export
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <a href={exportHref("xlsx")} download>
              Excel (.xlsx)
            </a>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <a href={exportHref("pdf")} download>
              PDF report
            </a>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <a href={exportHref("csv")} download>
              CSV
            </a>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {can.pay && pendingPaise > 0 && (
        <Button variant="outline" onClick={() => setPayOpen(true)}>
          <Wallet className="size-4" aria-hidden="true" /> Pay all due
        </Button>
      )}
      {can.approve && draftCount > 0 && (
        <ConfirmDialog
          trigger={
            <Button variant="outline">
              <CheckCheck className="size-4" aria-hidden="true" /> Approve all ({draftCount})
            </Button>
          }
          title={`Approve ${draftCount} draft payslip${draftCount === 1 ? "" : "s"}?`}
          description={`Salary expense for ${monthLabel} is posted to the ledger and advance deductions are recovered. Approved payslips can only be changed by cancelling them.`}
          confirmLabel="Approve all"
          onConfirm={approveAll}
        />
      )}
      {can.manage && (
        <Button onClick={generate} disabled={generating}>
          {generating ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Sparkles className="size-4" aria-hidden="true" />}
          Generate payroll
        </Button>
      )}
      {can.pay && (
        <PayMonthSheet open={payOpen} onOpenChange={setPayOpen} month={month} monthLabel={monthLabel} pendingPaise={pendingPaise} />
      )}
    </>
  );
}
