import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { BookOpenText } from "lucide-react";
import { AccessDenied } from "@/components/common/access-denied";
import { EmptyState } from "@/components/common/empty-state";
import { PageHeader } from "@/components/common/page-header";
import { StatusBadge } from "@/components/common/status-badge";
import { BankingTabs } from "@/components/banking/banking-tabs";
import { SyncCrmButton } from "@/components/banking/journal-actions";
import { NewJournalButton } from "@/components/banking/manual-journal-sheet";
import { DataCard } from "@/components/data-table/data-card";
import { ListPagination } from "@/components/data-table/list-pagination";
import { ListToolbar } from "@/components/data-table/list-toolbar";
import { ListBody, ListView } from "@/components/data-table/list-view";
import { SortableHeader } from "@/components/data-table/sortable-header";
import { TableSkeleton } from "@/components/data-table/table-skeleton";
import { RangePicker } from "@/components/reports/range-picker";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireUser } from "@/lib/auth/current-user";
import { JOURNAL_SOURCE_LABELS, JOURNAL_SOURCE_TYPES, optionsOf } from "@/lib/constants";
import { enumParam, parseListParams, type SearchParamsRecord } from "@/lib/list-params";
import { hasPermission } from "@/lib/permissions";
import { resolveReportRange } from "@/lib/report-range";
import { cn } from "@/lib/utils";
import { formatDate } from "@/lib/utils/date";
import { formatINR } from "@/lib/utils/money";
import { JOURNAL_SORTS, listJournals } from "@/services/accounts/journal.service";

export const metadata: Metadata = { title: "Journal entries" };

async function HeaderActions() {
  const user = await requireUser();
  if (!hasPermission(user, "journals:write")) return null;
  return (
    <>
      <SyncCrmButton />
      <NewJournalButton />
    </>
  );
}

async function Journals({ searchParams }: { searchParams: Promise<SearchParamsRecord> }) {
  const user = await requireUser();
  if (!hasPermission(user, "accounts:read")) return <AccessDenied />;
  const sp = await searchParams;
  const params = parseListParams(sp, { sortable: JOURNAL_SORTS, defaultSort: "date" });
  const range = resolveReportRange(sp);
  const sourceType = enumParam(sp, "source", JOURNAL_SOURCE_TYPES);
  const result = await listJournals(params, { sourceType, from: range.from, to: range.to });

  return (
    <ListView defaultSort="date">
      <ListToolbar
        searchPlaceholder="Search entry number, narration, reference…"
        filters={[{ key: "source", label: "Sources", options: optionsOf(JOURNAL_SOURCE_TYPES, JOURNAL_SOURCE_LABELS) }]}
      >
        <RangePicker preset={range.preset} from={range.fromInput} to={range.toInput} />
      </ListToolbar>
      <ListBody>
        <DataCard>
          {result.rows.length === 0 ? (
            <EmptyState
              icon={BookOpenText}
              title="No journal entries in this period"
              description="Every invoice, payment, expense, salary and transfer creates a balanced entry here automatically."
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <SortableHeader field="date">Date</SortableHeader>
                  <SortableHeader field="entryNumber">Entry</SortableHeader>
                  <TableHead>Narration</TableHead>
                  <TableHead className="hidden lg:table-cell">Source</TableHead>
                  <SortableHeader field="totalPaise" align="right">
                    Amount
                  </SortableHeader>
                </TableRow>
              </TableHeader>
              <TableBody className="stagger">
                {result.rows.map((j) => (
                  <TableRow key={j.id} className={cn("group", j.reversed && "opacity-70")}>
                    <TableCell className="whitespace-nowrap">{formatDate(j.date)}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      <Link href={`/accounts/banking/journals/${j.id}`} className="group-hover:text-primary font-medium">
                        {j.entryNumber}
                      </Link>
                    </TableCell>
                    <TableCell className="max-w-96">
                      <span className="flex items-center gap-2">
                        <span className="truncate">{j.narration}</span>
                        {j.reversed && <StatusBadge tone="muted">Reversed</StatusBadge>}
                        {j.isReversal && <StatusBadge tone="warning">Reversal</StatusBadge>}
                      </span>
                    </TableCell>
                    <TableCell className="text-muted-foreground hidden whitespace-nowrap lg:table-cell">
                      {JOURNAL_SOURCE_LABELS[j.sourceType]}
                      {j.sourceLabel && ` · ${j.sourceLabel}`}
                    </TableCell>
                    <TableCell className="text-right font-medium whitespace-nowrap tabular-nums">{formatINR(j.totalPaise)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </DataCard>
      </ListBody>
      {result.total > 0 && (
        <ListPagination page={result.page} pageCount={result.pageCount} pageSize={result.pageSize} total={result.total} noun="entries" />
      )}
    </ListView>
  );
}

export default function JournalsPage(props: PageProps<"/accounts/banking/journals">) {
  return (
    <>
      <PageHeader
        title="Journal entries"
        description="The double-entry record behind every rupee. Entries are never edited — corrections are posted as reversals."
        actions={
          <Suspense fallback={null}>
            <HeaderActions />
          </Suspense>
        }
      >
        <BankingTabs active="journals" />
      </PageHeader>
      <Suspense fallback={<TableSkeleton columns={5} />}>
        <Journals searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
