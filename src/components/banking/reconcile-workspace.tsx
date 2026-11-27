"use client";

import { CheckCircle2, Loader2 } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { EmptyState } from "@/components/common/empty-state";
import { DataCard } from "@/components/data-table/data-card";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/client/api";
import { cn } from "@/lib/utils";
import { formatDate } from "@/lib/utils/date";
import { formatINR, rupeesToPaise } from "@/lib/utils/money";
import type { ReconcileLine } from "@/services/accounts/banking.service";

const keyOf = (l: ReconcileLine) => `${l.entryId}:${l.lineId}`;

/**
 * Bank reconciliation: tick the transactions that appear on the bank
 * statement until the cleared balance equals the statement balance.
 */
export function ReconcileWorkspace({
  accountId,
  accountName,
  statementDate,
  clearedBalancePaise,
  lines,
  canReconcile,
}: {
  accountId: string;
  accountName: string;
  statementDate: string;
  clearedBalancePaise: number;
  lines: ReconcileLine[];
  canReconcile: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  const [date, setDate] = useState(statementDate);
  const [statementText, setStatementText] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmOpen, setConfirmOpen] = useState(false);

  const statementPaise = useMemo(() => {
    try {
      return statementText.trim() ? rupeesToPaise(statementText) : null;
    } catch {
      return null;
    }
  }, [statementText]);
  const selectedPaise = lines.filter((l) => selected.has(keyOf(l))).reduce((t, l) => t + l.debitPaise - l.creditPaise, 0);
  const cleared = clearedBalancePaise + selectedPaise;
  const difference = statementPaise === null ? null : statementPaise - cleared;
  const allSelected = lines.length > 0 && selected.size === lines.length;

  function toggle(key: string, on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  return (
    <div className="stagger flex flex-col gap-6">
      <Card className="gap-4 p-5">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="statement-date">Statement date</Label>
            <div className="flex gap-2">
              <Input id="statement-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="tabular-nums" />
              <Button
                type="button"
                variant="outline"
                disabled={!date || date === statementDate || pending}
                onClick={() => {
                  setSelected(new Set());
                  startTransition(() => router.replace(`${pathname}?date=${date}`, { scroll: false }));
                }}
              >
                {pending ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : "Load"}
              </Button>
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="statement-balance">Statement closing balance</Label>
            <InputGroup>
              <InputGroupAddon>
                <InputGroupText>₹</InputGroupText>
              </InputGroupAddon>
              <InputGroupInput
                id="statement-balance"
                inputMode="decimal"
                value={statementText}
                onChange={(e) => setStatementText(e.target.value)}
                placeholder="As printed on the statement"
                className="tabular-nums"
              />
            </InputGroup>
          </div>
          <div className="flex flex-col gap-1">
            <p className="text-muted-foreground text-xs font-medium tracking-wide uppercase">Cleared balance</p>
            <p className="text-xl font-semibold tabular-nums">{formatINR(cleared)}</p>
            <p className="text-muted-foreground text-xs">Previously cleared {formatINR(clearedBalancePaise)} + {selected.size} ticked</p>
          </div>
          <div className="flex flex-col gap-1">
            <p className="text-muted-foreground text-xs font-medium tracking-wide uppercase">Difference</p>
            <p
              className={cn(
                "text-xl font-semibold tabular-nums",
                difference === 0 ? "text-emerald-600 dark:text-emerald-400" : difference !== null && "text-destructive",
              )}
            >
              {difference === null ? "—" : formatINR(difference)}
            </p>
            <p className="text-muted-foreground text-xs">Must be zero to finish</p>
          </div>
        </div>
        {canReconcile && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
            <Button disabled={difference !== 0} onClick={() => setConfirmOpen(true)}>
              <CheckCircle2 className="size-4" aria-hidden="true" /> Finish reconciliation
            </Button>
          </div>
        )}
      </Card>

      <DataCard>
        {lines.length === 0 ? (
          <EmptyState icon={CheckCircle2} title="Nothing to reconcile" description="Every transaction up to this date has been matched to a statement." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/40 hover:bg-muted/40">
                <TableHead className="w-10">
                  <Checkbox
                    checked={allSelected ? true : selected.size > 0 ? "indeterminate" : false}
                    onCheckedChange={(v) => setSelected(v === true ? new Set(lines.map(keyOf)) : new Set())}
                    aria-label="Tick all"
                  />
                </TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Details</TableHead>
                <TableHead className="text-right">Money in</TableHead>
                <TableHead className="text-right">Money out</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((l) => {
                const key = keyOf(l);
                const checked = selected.has(key);
                return (
                  <TableRow key={key} data-state={checked ? "selected" : undefined} className="cursor-pointer" onClick={() => toggle(key, !checked)}>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <Checkbox checked={checked} onCheckedChange={(v) => toggle(key, v === true)} aria-label={`Tick ${l.entryNumber}`} />
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{formatDate(l.date)}</TableCell>
                    <TableCell className="max-w-96">
                      <span className="block truncate">{l.narration}</span>
                      <span className="text-muted-foreground block truncate text-xs">
                        {l.entryNumber}
                        {l.sourceLabel && ` · ${l.sourceLabel}`}
                      </span>
                    </TableCell>
                    <TableCell className="text-right font-medium whitespace-nowrap text-emerald-700 dark:text-emerald-400">
                      {l.debitPaise ? formatINR(l.debitPaise) : ""}
                    </TableCell>
                    <TableCell className="text-right font-medium whitespace-nowrap">{l.creditPaise ? formatINR(l.creditPaise) : ""}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </DataCard>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={`Reconcile ${accountName}?`}
        description={`${selected.size} transaction${selected.size === 1 ? "" : "s"} will be marked as cleared against the statement of ${formatDate(`${statementDate}T00:00:00+05:30`)} with a balance of ${formatINR(statementPaise ?? 0)}.`}
        confirmLabel="Finish reconciliation"
        onConfirm={async () => {
          await api(`/api/accounts/money-accounts/${accountId}/reconcile`, {
            body: {
              statementDate,
              statementBalance: statementText,
              lines: lines.filter((l) => selected.has(keyOf(l))).map((l) => ({ entry: l.entryId, line: l.lineId })),
            },
          });
          toast.success("Reconciliation saved");
          setSelected(new Set());
          setStatementText("");
          router.refresh();
        }}
      />
    </div>
  );
}
