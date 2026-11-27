import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ClipboardList, HandCoins, Hourglass, RefreshCcw } from "lucide-react";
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
import { AdvanceActions, NewAdvanceButton } from "@/components/payroll/advance-actions";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireUser } from "@/lib/auth/current-user";
import { ADVANCE_STATUS_LABELS, ADVANCE_STATUSES, optionsOf } from "@/lib/constants";
import { formatMonthKey } from "@/lib/hr/calendar";
import { enumParam, parseListParams, type SearchParamsRecord } from "@/lib/list-params";
import { hasAnyPermission, hasPermission } from "@/lib/permissions";
import { ADVANCE_STATUS_TONES } from "@/lib/status-tones";
import { formatDate } from "@/lib/utils/date";
import { formatINR } from "@/lib/utils/money";
import { getOwnEmployee } from "@/services/hr/employee-access";
import { ADVANCE_SORTS, advanceSummary, canSeeAllAdvances, listAdvances } from "@/services/hr/advance.service";

export const metadata: Metadata = { title: "Salary Advances" };

async function HeaderActions() {
  const user = await requireUser();
  const own = await getOwnEmployee(user);
  return (
    <NewAdvanceButton
      canChooseEmployee={hasAnyPermission(user, ["advances:approve", "payroll:manage"])}
      selfLinked={Boolean(own?.isActive)}
    />
  );
}

async function AdvancesList({ searchParams }: { searchParams: Promise<SearchParamsRecord> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const params = parseListParams(sp, { sortable: ADVANCE_SORTS, defaultSort: "createdAt" });
  const status = enumParam(sp, "status", ADVANCE_STATUSES);
  const all = canSeeAllAdvances(user);
  const [result, summary, own] = await Promise.all([
    listAdvances(user, params, { status }),
    advanceSummary(user),
    all ? Promise.resolve(null) : getOwnEmployee(user),
  ]);
  const can = { review: hasPermission(user, "advances:approve"), pay: hasPermission(user, "payroll:pay") };

  if (!all && !own) {
    return (
      <DataCard>
        <EmptyState
          icon={HandCoins}
          title="Your login is not linked to an employee record"
          description="Ask HR to link your account to your employee profile to request salary advances."
        />
      </DataCard>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="stagger grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Outstanding balance" value={summary.outstandingPaise} format="inr" icon={HandCoins} hint="Paid out, still to be recovered" />
        <StatCard label="Pending requests" value={summary.pendingRequests} icon={Hourglass} accent={summary.pendingRequests ? "warning" : "success"} />
        <StatCard label="Approved, not paid" value={summary.awaitingPayment} icon={ClipboardList} accent="info" />
        <StatCard label="Being recovered" value={summary.recovering} icon={RefreshCcw} accent="success" />
      </div>
      <ListView defaultSort="createdAt">
        <ListToolbar
          searchPlaceholder={all ? "Search employee, advance no., reason…" : "Search advance no., reason…"}
          filters={[{ key: "status", label: "Statuses", options: optionsOf(ADVANCE_STATUSES, ADVANCE_STATUS_LABELS) }]}
        />
        <ListBody>
          <DataCard>
            {result.rows.length === 0 ? (
              <EmptyState
                icon={HandCoins}
                title={params.q || status ? "No advances match your filters" : "No salary advances yet"}
                description={params.q || status ? "Try a different search or clear the filters." : "Advance requests and their recovery appear here."}
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/40 hover:bg-muted/40">
                    <SortableHeader field="advanceNumber">Advance</SortableHeader>
                    <SortableHeader field="requestedPaise" align="right">
                      Amount
                    </SortableHeader>
                    <TableHead className="hidden md:table-cell">Recovery</TableHead>
                    <TableHead className="hidden text-right sm:table-cell">Outstanding</TableHead>
                    <TableHead>Status</TableHead>
                    <SortableHeader field="createdAt" className="hidden lg:table-cell">
                      Requested
                    </SortableHeader>
                    <TableHead className="w-10">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody className="stagger">
                  {result.rows.map((row) => (
                    <TableRow key={row.id} className="group">
                      <TableCell className="max-w-64">
                        <Link href={`/accounts/advances/${row.id}`} className="flex flex-col gap-0.5 outline-none">
                          <span className="group-hover:text-primary truncate font-medium transition-colors">
                            {all ? row.employeeName : row.advanceNumber}
                          </span>
                          <span className="text-muted-foreground truncate text-xs">
                            {all ? `${row.advanceNumber} · ${row.employeeCode}` : row.reason}
                          </span>
                        </Link>
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        <span className="font-medium">{formatINR(row.approvedPaise || row.requestedPaise)}</span>
                        {row.approvedPaise > 0 && row.approvedPaise !== row.requestedPaise && (
                          <span className="text-muted-foreground block text-xs">asked {formatINR(row.requestedPaise)}</span>
                        )}
                      </TableCell>
                      <TableCell className="text-muted-foreground hidden text-sm md:table-cell">
                        {row.monthlyDeductionPaise ? `${formatINR(row.monthlyDeductionPaise)}/month` : "—"}
                        {row.recoveryStartMonth && <span className="block text-xs">from {formatMonthKey(row.recoveryStartMonth)}</span>}
                      </TableCell>
                      <TableCell className="hidden text-right whitespace-nowrap sm:table-cell">
                        {row.outstandingPaise ? formatINR(row.outstandingPaise) : "—"}
                      </TableCell>
                      <TableCell>
                        <EnumBadge value={row.status} labels={ADVANCE_STATUS_LABELS} tones={ADVANCE_STATUS_TONES} />
                      </TableCell>
                      <TableCell className="text-muted-foreground hidden whitespace-nowrap lg:table-cell">{formatDate(row.createdAt)}</TableCell>
                      <TableCell>
                        <AdvanceActions
                          advance={row}
                          status={row.status}
                          can={{ ...can, cancel: can.review || row.employeeId === own?.id }}
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </DataCard>
        </ListBody>
        {result.total > 0 && (
          <ListPagination page={result.page} pageCount={result.pageCount} pageSize={result.pageSize} total={result.total} noun="advances" />
        )}
      </ListView>
    </div>
  );
}

export default function AdvancesPage(props: PageProps<"/accounts/advances">) {
  return (
    <>
      <PageHeader
        title="Salary Advances"
        description="Requests, approvals, payouts and recovery through payroll."
        actions={
          <Suspense fallback={null}>
            <HeaderActions />
          </Suspense>
        }
      />
      <Suspense
        fallback={
          <div className="flex flex-col gap-6">
            <CardsSkeleton count={4} />
            <TableSkeleton columns={6} />
          </div>
        }
      >
        <AdvancesList searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
