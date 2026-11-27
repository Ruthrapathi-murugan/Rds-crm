import { BookOpen } from "lucide-react";
import { StatusBadge } from "@/components/common/status-badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate } from "@/lib/utils/date";
import { formatINR } from "@/lib/utils/money";
import type { SourceJournalEntry } from "@/services/accounts/income.service";

/** The double-entry journal entries a record created, for audit on detail pages. */
export function LedgerEntriesCard({ entries, emptyText = "Nothing has been posted to the ledger yet." }: { entries: SourceJournalEntry[]; emptyText?: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <BookOpen className="text-muted-foreground size-4" aria-hidden="true" /> Ledger entries
        </CardTitle>
        <CardDescription>Posted automatically. Corrections appear as reversing entries — nothing is edited or deleted.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {entries.length === 0 ? (
          <p className="text-muted-foreground text-sm">{emptyText}</p>
        ) : (
          entries.map((entry) => (
            <div key={entry.id} className="rounded-lg border">
              <div className="bg-muted/40 flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-xs">
                <span className="font-medium">
                  {entry.entryNumber} · {formatDate(entry.date)}
                </span>
                <span className="flex items-center gap-2">
                  {entry.reversal && <StatusBadge tone="warning">Reversal</StatusBadge>}
                  {entry.reversed && <StatusBadge tone="muted">Reversed</StatusBadge>}
                </span>
              </div>
              <p className="text-muted-foreground px-3 pt-2 text-xs">{entry.narration}</p>
              <table className="w-full text-sm">
                <thead className="sr-only">
                  <tr>
                    <th>Account</th>
                    <th>Debit</th>
                    <th>Credit</th>
                  </tr>
                </thead>
                <tbody>
                  {entry.lines.map((line, i) => (
                    <tr key={i} className="border-b last:border-0">
                      <td className="px-3 py-1.5">
                        <span className={line.creditPaise ? "pl-4" : ""}>
                          <span className="text-muted-foreground mr-1.5 text-xs tabular-nums">{line.code}</span>
                          {line.account}
                        </span>
                      </td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{line.debitPaise ? `Dr ${formatINR(line.debitPaise)}` : ""}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{line.creditPaise ? `Cr ${formatINR(line.creditPaise)}` : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}
