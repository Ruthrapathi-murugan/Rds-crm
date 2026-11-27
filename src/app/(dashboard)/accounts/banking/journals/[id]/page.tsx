import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AccessDenied } from "@/components/common/access-denied";
import { DetailList } from "@/components/common/detail-list";
import { PageHeader } from "@/components/common/page-header";
import { StatusBadge } from "@/components/common/status-badge";
import { ReverseJournalButton } from "@/components/banking/journal-actions";
import { DataCard } from "@/components/data-table/data-card";
import { DetailSkeleton } from "@/components/data-table/table-skeleton";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireUser } from "@/lib/auth/current-user";
import { JOURNAL_SOURCE_LABELS } from "@/lib/constants";
import { hasPermission } from "@/lib/permissions";
import { formatDate, formatDateTime } from "@/lib/utils/date";
import { formatINR } from "@/lib/utils/money";
import { journalSourceHref } from "@/services/accounts/banking.service";
import { getJournal } from "@/services/accounts/journal.service";

export const metadata: Metadata = { title: "Journal entry" };

async function JournalDetail({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!hasPermission(user, "accounts:read")) return <AccessDenied />;
  const { id } = await params;
  const journal = await getJournal(id);
  if (!journal) notFound();
  const debits = journal.lines.reduce((t, l) => t + l.debitPaise, 0);
  const credits = journal.lines.reduce((t, l) => t + l.creditPaise, 0);
  const sourceHref = journal.sourceType === "manual" ? null : journalSourceHref(journal.sourceType, journal.sourceId, journal.id);

  return (
    <>
      <PageHeader
        back={{ href: "/accounts/banking/journals", label: "Journal entries" }}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {journal.entryNumber}
            {journal.reversed && <StatusBadge tone="muted">Reversed</StatusBadge>}
            {journal.isReversal && <StatusBadge tone="warning">Reversal</StatusBadge>}
          </span>
        }
        description={`${formatDate(journal.date)} · ${JOURNAL_SOURCE_LABELS[journal.sourceType]}${journal.sourceLabel ? ` · ${journal.sourceLabel}` : ""}`}
        actions={journal.canReverse && hasPermission(user, "journals:write") ? <ReverseJournalButton id={journal.id} entryNumber={journal.entryNumber} /> : null}
      />
      <div className="stagger grid gap-6 lg:grid-cols-3">
        <DataCard className="lg:col-span-2">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/40 hover:bg-muted/40">
                <TableHead>Account</TableHead>
                <TableHead className="hidden md:table-cell">Memo</TableHead>
                <TableHead className="text-right">Debit</TableHead>
                <TableHead className="text-right">Credit</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {journal.lines.map((l) => (
                <TableRow key={l.id}>
                  <TableCell>
                    <span className="font-medium">{l.accountName}</span>
                    <span className="text-muted-foreground block text-xs">
                      {l.accountCode}
                      {l.reconciled && " · Reconciled"}
                    </span>
                  </TableCell>
                  <TableCell className="text-muted-foreground hidden max-w-64 truncate md:table-cell">{l.memo}</TableCell>
                  <TableCell className="text-right whitespace-nowrap tabular-nums">{l.debitPaise ? formatINR(l.debitPaise) : ""}</TableCell>
                  <TableCell className="text-right whitespace-nowrap tabular-nums">{l.creditPaise ? formatINR(l.creditPaise) : ""}</TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell className="font-semibold">Total</TableCell>
                <TableCell className="hidden md:table-cell" />
                <TableCell className="text-right font-semibold tabular-nums">{formatINR(debits)}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{formatINR(credits)}</TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        </DataCard>
        <Card>
          <CardHeader>
            <CardTitle>Details</CardTitle>
          </CardHeader>
          <CardContent>
            <DetailList
              columns={1}
              items={[
                { label: "Narration", value: journal.narration },
                {
                  label: "Source",
                  value: sourceHref ? (
                    <Link href={sourceHref} className="text-primary hover:underline">
                      {JOURNAL_SOURCE_LABELS[journal.sourceType]}
                      {journal.sourceLabel && ` · ${journal.sourceLabel}`}
                    </Link>
                  ) : (
                    JOURNAL_SOURCE_LABELS[journal.sourceType]
                  ),
                },
                {
                  label: "Reversed by",
                  value: journal.reversedBy ? (
                    <Link href={`/accounts/banking/journals/${journal.reversedBy.id}`} className="text-primary hover:underline">
                      {journal.reversedBy.entryNumber}
                    </Link>
                  ) : null,
                },
                {
                  label: "Reversal of",
                  value: journal.reversalOf ? (
                    <Link href={`/accounts/banking/journals/${journal.reversalOf.id}`} className="text-primary hover:underline">
                      {journal.reversalOf.entryNumber}
                    </Link>
                  ) : null,
                },
                { label: "Posted by", value: journal.createdByName ?? "System" },
                { label: "Posted at", value: formatDateTime(journal.createdAt) },
              ]}
            />
            {!journal.canReverse && journal.sourceType !== "manual" && !journal.isReversal && !journal.reversed && (
              <p className="text-muted-foreground mt-4 text-xs">
                Automatic entries are corrected by cancelling or voiding the record that created them, which posts the reversal.
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}

export default function JournalPage(props: PageProps<"/accounts/banking/journals/[id]">) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <JournalDetail params={props.params} />
    </Suspense>
  );
}
