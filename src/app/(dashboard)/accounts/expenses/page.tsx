import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { BarChart3, CalendarCheck, Clock, Paperclip, TrendingDown, Wallet } from "lucide-react";
import { ExpenseActions, NewExpenseButton } from "@/components/accounts/expense-components";
import { expenseFilters } from "@/components/accounts/list-filters";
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
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireUser } from "@/lib/auth/current-user";
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS, EXPENSE_STATUS_LABELS, EXPENSE_STATUSES, optionsOf } from "@/lib/constants";
import { parseListParams, type SearchParamsRecord } from "@/lib/list-params";
import { hasPermission } from "@/lib/permissions";
import { EXPENSE_STATUS_TONES } from "@/lib/status-tones";
import { cn } from "@/lib/utils";
import { formatDate } from "@/lib/utils/date";
import { formatINR } from "@/lib/utils/money";
import { EXPENSE_SORTS, expenseSummary, expenseVendors, listExpenses } from "@/services/accounts/expense.service";
import { moneyAccountOptions } from "@/services/accounts/money-accounts";

export const metadata: Metadata = { title: "Expense Management" };

async function HeaderActions() {
  const user = await requireUser();
  if (!hasPermission(user, "accounts:read")) return null;
  return (
    <>
      <Button asChild variant="outline">
        <Link href="/accounts/expenses/report">
          <BarChart3 className="size-4" aria-hidden="true" /> Monthly report
        </Link>
      </Button>
      <ExportMenu href="/api/accounts/expenses/export" />
      {hasPermission(user, "accounts:write") && (
        <NewExpenseButton accounts={await moneyAccountOptions()} canApprove={hasPermission(user, "expenses:approve")} />
      )}
    </>
  );
}

async function Summary() {
  const user = await requireUser();
  if (!hasPermission(user, "accounts:read")) return null;
  const s = await expenseSummary();
  return (
    <div className="stagger grid gap-4 sm:grid-cols-3">
      <StatCard label="Paid this month" value={s.paidThisMonth} format="inr" icon={CalendarCheck} hint="Including GST, IST calendar month" />
      <StatCard
        label="Awaiting approval"
        value={s.pendingApproval}
        format="inr"
        icon={Clock}
        accent="warning"
        hint={`${s.pendingCount} expense${s.pendingCount === 1 ? "" : "s"}`}
        href="/accounts/expenses?status=pending_approval"
      />
      <StatCard
        label="Approved, not paid"
        value={s.approvedUnpaid}
        format="inr"
        icon={Wallet}
        accent="info"
        hint={`${s.unpaidCount} to pay`}
        href="/accounts/expenses?status=approved"
      />
    </div>
  );
}

async function ExpenseList({ searchParams }: { searchParams: Promise<SearchParamsRecord> }) {
  const user = await requireUser();
  if (!hasPermission(user, "accounts:read")) return <AccessDenied />;
  const sp = await searchParams;
  const params = parseListParams(sp, { sortable: EXPENSE_SORTS, defaultSort: "expenseDate" });
  const filters = expenseFilters(sp);
  const permissions = { write: hasPermission(user, "accounts:write"), approve: hasPermission(user, "expenses:approve") };
  const [result, vendors, accounts] = await Promise.all([
    listExpenses(user, params, filters),
    expenseVendors(),
    permissions.write ? moneyAccountOptions() : Promise.resolve([]),
  ]);
  const hasFilters = Boolean(params.q || filters.category || filters.status || filters.from || filters.to || filters.vendor);

  return (
    <ListView defaultSort="expenseDate">
      <ListToolbar
        searchPlaceholder="Search expense no., description, vendor, bill…"
        filters={[
          { key: "category", label: "Categories", options: optionsOf(EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS) },
          { key: "status", label: "Statuses", options: optionsOf(EXPENSE_STATUSES, EXPENSE_STATUS_LABELS) },
          ...(vendors.length ? [{ key: "vendor", label: "Vendors", options: vendors.map((v) => ({ value: v, label: v })) }] : []),
        ]}
      >
        <DateRangeFilter />
      </ListToolbar>
      <ListBody>
        <DataCard>
          {result.rows.length === 0 ? (
            <EmptyState
              icon={TrendingDown}
              title={hasFilters ? "No expenses match your filters" : "No expenses recorded yet"}
              description={hasFilters ? "Try a different search, date range or filter." : "Add rent, internet, software, travel and other business expenses with their bills."}
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <SortableHeader field="expenseNumber">Expense</SortableHeader>
                  <TableHead className="hidden lg:table-cell">Category</TableHead>
                  <TableHead className="hidden md:table-cell">Vendor</TableHead>
                  <SortableHeader field="expenseDate">Date</SortableHeader>
                  <SortableHeader field="totalPaise" align="right">
                    Total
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
                    <TableCell className="max-w-72">
                      <Link href={`/accounts/expenses/${row.id}`} className="flex flex-col gap-0.5 outline-none">
                        <span className="group-hover:text-primary truncate font-medium transition-colors">{row.description}</span>
                        <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
                          {row.expenseNumber}
                          {row.billNumber && ` · Bill ${row.billNumber}`}
                          {row.attachmentCount > 0 && <Paperclip className="size-3" aria-label={`${row.attachmentCount} attachments`} />}
                        </span>
                      </Link>
                    </TableCell>
                    <TableCell className="text-muted-foreground hidden lg:table-cell">{EXPENSE_CATEGORY_LABELS[row.category]}</TableCell>
                    <TableCell className="text-muted-foreground hidden max-w-48 truncate md:table-cell">{row.vendorName || "—"}</TableCell>
                    <TableCell className="whitespace-nowrap">{formatDate(row.expenseDate)}</TableCell>
                    <TableCell className={cn("text-right whitespace-nowrap", ["cancelled", "rejected"].includes(row.status) && "text-muted-foreground line-through")}>
                      <span className="font-medium">{formatINR(row.totalPaise)}</span>
                      {row.gstPaise > 0 && <span className="text-muted-foreground block text-xs">incl. GST {formatINR(row.gstPaise)}</span>}
                    </TableCell>
                    <TableCell>
                      <EnumBadge value={row.status} labels={EXPENSE_STATUS_LABELS} tones={EXPENSE_STATUS_TONES} />
                    </TableCell>
                    <TableCell>
                      <ExpenseActions
                        expense={{ id: row.id, expenseNumber: row.expenseNumber, status: row.status, totalPaise: row.totalPaise }}
                        accounts={accounts}
                        permissions={permissions}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </DataCard>
      </ListBody>
      {result.total > 0 && <ListPagination page={result.page} pageCount={result.pageCount} pageSize={result.pageSize} total={result.total} noun="expenses" />}
    </ListView>
  );
}

export default function ExpensesPage(props: PageProps<"/accounts/expenses">) {
  return (
    <>
      <PageHeader
        title="Expense Management"
        description="Business expenses with bills, approval and payment. Paid expenses post to the ledger automatically."
        actions={
          <Suspense fallback={null}>
            <HeaderActions />
          </Suspense>
        }
      />
      <Suspense fallback={<CardsSkeleton count={3} />}>
        <Summary />
      </Suspense>
      <Suspense fallback={<TableSkeleton columns={6} />}>
        <ExpenseList searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
