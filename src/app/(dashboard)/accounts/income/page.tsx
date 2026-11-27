import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { CalendarCheck, Clock, TrendingUp } from "lucide-react";
import { incomeFilters } from "@/components/accounts/list-filters";
import { IncomeActions, NewIncomeButton } from "@/components/accounts/income-components";
import { DateRangeFilter, ExportMenu } from "@/components/accounts/shared";
import { AccessDenied } from "@/components/common/access-denied";
import { EmptyState } from "@/components/common/empty-state";
import { PageHeader } from "@/components/common/page-header";
import { StatCard } from "@/components/common/stat-card";
import { EnumBadge } from "@/components/common/status-badge";
import { DataCard } from "@/components/data-table/data-card";
import { ListPagination } from "@/components/data-table/list-pagination";
import { ListToolbar } from "@/components/data-table/list-toolbar";
import { ListBody, ListView } from "@/components/data-table/list-view";
import { SortableHeader } from "@/components/data-table/sortable-header";
import { CardsSkeleton, TableSkeleton } from "@/components/data-table/table-skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireUser } from "@/lib/auth/current-user";
import { INCOME_CATEGORIES, INCOME_CATEGORY_LABELS, INCOME_STATUS_LABELS, INCOME_STATUSES, optionsOf, PAYMENT_METHOD_LABELS } from "@/lib/constants";
import { parseListParams, type SearchParamsRecord } from "@/lib/list-params";
import { hasPermission } from "@/lib/permissions";
import { INCOME_STATUS_TONES } from "@/lib/status-tones";
import { cn } from "@/lib/utils";
import { formatDate } from "@/lib/utils/date";
import { formatINR } from "@/lib/utils/money";
import { INCOME_SORTS, incomeSummary, listIncome } from "@/services/accounts/income.service";
import { moneyAccountOptions } from "@/services/accounts/money-accounts";

export const metadata: Metadata = { title: "Income Management" };

async function HeaderActions() {
  const user = await requireUser();
  if (!hasPermission(user, "accounts:read")) return null;
  return (
    <>
      <ExportMenu href="/api/accounts/income/export" />
      {hasPermission(user, "accounts:write") && <NewIncomeButton accounts={await moneyAccountOptions()} />}
    </>
  );
}

async function Summary({ searchParams }: { searchParams: Promise<SearchParamsRecord> }) {
  const user = await requireUser();
  if (!hasPermission(user, "accounts:read")) return null;
  const filters = incomeFilters(await searchParams);
  const summary = await incomeSummary(filters);
  const filtered = Boolean(filters.from || filters.to || filters.category || filters.customer);
  return (
    <div className="stagger grid gap-4 sm:grid-cols-3">
      <StatCard label="Received this month" value={summary.thisMonth} format="inr" icon={CalendarCheck} accent="success" hint="Direct income, IST calendar month" />
      <StatCard label={filtered ? "Received (filtered)" : "Received all time"} value={summary.received} format="inr" icon={TrendingUp} hint={`${summary.count} active entries`} />
      <StatCard label="Pending income" value={summary.pending} format="inr" icon={Clock} accent="warning" href="/accounts/income?status=pending" hint="Expected but not yet received" />
    </div>
  );
}

async function IncomeList({ searchParams }: { searchParams: Promise<SearchParamsRecord> }) {
  const user = await requireUser();
  if (!hasPermission(user, "accounts:read")) return <AccessDenied />;
  const sp = await searchParams;
  const params = parseListParams(sp, { sortable: INCOME_SORTS, defaultSort: "date" });
  const filters = incomeFilters(sp);
  const canWrite = hasPermission(user, "accounts:write");
  const [result, accounts] = await Promise.all([listIncome(user, params, filters), canWrite ? moneyAccountOptions() : Promise.resolve([])]);
  const hasFilters = Boolean(params.q || filters.category || filters.status || filters.from || filters.to || filters.customer);

  return (
    <ListView defaultSort="date">
      <ListToolbar
        searchPlaceholder="Search income no., client, invoice, reference…"
        filters={[
          { key: "category", label: "Categories", options: optionsOf(INCOME_CATEGORIES, INCOME_CATEGORY_LABELS) },
          { key: "status", label: "Statuses", options: optionsOf(INCOME_STATUSES, INCOME_STATUS_LABELS) },
        ]}
      >
        <DateRangeFilter />
      </ListToolbar>
      <ListBody>
        <DataCard>
          {result.rows.length === 0 ? (
            <EmptyState
              icon={TrendingUp}
              title={hasFilters ? "No income matches your filters" : "No income recorded yet"}
              description={
                hasFilters
                  ? "Try a different search, date range or filter."
                  : "Record income that does not come through a CRM invoice — consulting fees, one-off jobs, other receipts."
              }
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <SortableHeader field="incomeNumber">Income</SortableHeader>
                  <TableHead>Client</TableHead>
                  <TableHead className="hidden lg:table-cell">Category</TableHead>
                  <SortableHeader field="date">Date</SortableHeader>
                  <TableHead className="hidden md:table-cell">Method</TableHead>
                  <SortableHeader field="amountPaise" align="right">
                    Amount
                  </SortableHeader>
                  <TableHead>Status</TableHead>
                  <TableHead className="w-10">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="stagger">
                {result.rows.map((row) => (
                  <TableRow key={row.id} className="group">
                    <TableCell>
                      <Link href={`/accounts/income/${row.id}`} className="flex flex-col gap-0.5 outline-none">
                        <span className="group-hover:text-primary font-medium transition-colors">{row.incomeNumber}</span>
                        {row.invoiceNumber && <span className="text-muted-foreground text-xs">Inv {row.invoiceNumber}</span>}
                      </Link>
                    </TableCell>
                    <TableCell className="max-w-56">
                      <span className="block truncate">{row.clientName || "—"}</span>
                      {(row.projectName || row.serviceReference) && (
                        <span className="text-muted-foreground block truncate text-xs">{row.projectName ?? row.serviceReference}</span>
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground hidden lg:table-cell">{INCOME_CATEGORY_LABELS[row.category]}</TableCell>
                    <TableCell className="whitespace-nowrap">{formatDate(row.date)}</TableCell>
                    <TableCell className="text-muted-foreground hidden md:table-cell">
                      {PAYMENT_METHOD_LABELS[row.method]}
                      {row.accountName && <span className="block text-xs">{row.accountName}</span>}
                    </TableCell>
                    <TableCell className={cn("text-right font-medium whitespace-nowrap", row.status === "cancelled" && "text-muted-foreground line-through")}>
                      {formatINR(row.amountPaise)}
                    </TableCell>
                    <TableCell>
                      <EnumBadge value={row.status} labels={INCOME_STATUS_LABELS} tones={INCOME_STATUS_TONES} />
                    </TableCell>
                    <TableCell>
                      <IncomeActions
                        income={{ id: row.id, incomeNumber: row.incomeNumber, status: row.status, method: row.method, accountId: null }}
                        accounts={accounts}
                        canWrite={canWrite}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </DataCard>
      </ListBody>
      {result.total > 0 && <ListPagination page={result.page} pageCount={result.pageCount} pageSize={result.pageSize} total={result.total} noun="entries" />}
    </ListView>
  );
}

export default function IncomePage(props: PageProps<"/accounts/income">) {
  return (
    <>
      <PageHeader
        title="Income Management"
        description="Company income outside CRM invoices. Invoice payments are recorded under Payments and already count in the books."
        actions={
          <Suspense fallback={null}>
            <HeaderActions />
          </Suspense>
        }
      />
      <Suspense fallback={<CardsSkeleton count={3} />}>
        <Summary searchParams={props.searchParams} />
      </Suspense>
      <Suspense fallback={<TableSkeleton columns={7} />}>
        <IncomeList searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
