import type { Metadata } from "next";
import { Suspense } from "react";
import { CalendarOff } from "lucide-react";
import { EmptyState } from "@/components/common/empty-state";
import { PageHeader } from "@/components/common/page-header";
import { EnumBadge } from "@/components/common/status-badge";
import { DataCard } from "@/components/data-table/data-card";
import { ListPagination } from "@/components/data-table/list-pagination";
import { ListToolbar } from "@/components/data-table/list-toolbar";
import { ListBody, ListView } from "@/components/data-table/list-view";
import { SortableHeader } from "@/components/data-table/sortable-header";
import { CardsSkeleton, TableSkeleton } from "@/components/data-table/table-skeleton";
import { LeaveApplyButton } from "@/components/hr/leave-apply-button";
import { LeaveRowActions } from "@/components/hr/leave-row-actions";
import { UrlSelect } from "@/components/hr/url-controls";
import { ViewTabs } from "@/components/hr/view-tabs";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireUser } from "@/lib/auth/current-user";
import { LEAVE_STATUS_LABELS, LEAVE_STATUSES, LEAVE_TYPE_LABELS, LEAVE_TYPES, optionsOf } from "@/lib/constants";
import { enumParam, firstParam, parseListParams, type SearchParamsRecord } from "@/lib/list-params";
import { hasPermission } from "@/lib/permissions";
import { LEAVE_STATUS_TONES } from "@/lib/status-tones";
import { cn } from "@/lib/utils";
import { formatDate } from "@/lib/utils/date";
import { getOwnEmployee } from "@/services/hr/employee-access";
import { employeeOptions } from "@/services/hr/employee.service";
import { getLeaveBalances, LEAVE_SORTS, leaveStatusCounts, listLeaves } from "@/services/hr/leave.service";

export const metadata: Metadata = { title: "Leave" };

async function HeaderActions() {
  const user = await requireUser();
  const own = await getOwnEmployee(user);
  return <LeaveApplyButton onBehalf={hasPermission(user, "leave:approve")} hasOwnRecord={Boolean(own?.isActive)} />;
}

async function Balances({ searchParams }: { searchParams: Promise<SearchParamsRecord> }) {
  const user = await requireUser();
  const approver = hasPermission(user, "leave:approve");
  const sp = await searchParams;
  const own = await getOwnEmployee(user);
  const requested = approver ? (firstParam(sp, "balanceOf") ?? null) : null;
  if (!own && !requested && !approver) {
    return (
      <EmptyState icon={CalendarOff} title="No employee record linked" description="Ask HR to link your login to your employee record to apply for leave." />
    );
  }
  const options = approver ? await employeeOptions("", false) : [];
  const target = requested ?? own?.id ?? options[0]?.value ?? null;
  if (!target) return null;
  const data = await getLeaveBalances(user, target);
  const name = options.find((o) => o.value === data.employeeId)?.label;

  return (
    <section className="flex flex-col gap-3" aria-label="Leave balance">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="text-sm font-medium">
          Leave balance {data.self ? "(you)" : name ? `— ${name}` : ""} · leave year {data.yearLabel}
        </h2>
        {approver && options.length > 0 && <UrlSelect param="balanceOf" value={data.employeeId} options={options} label="Show balance for" />}
      </div>
      <div className="stagger grid grid-cols-2 gap-4 lg:grid-cols-4">
        {data.balances.map((b) => (
          <Card key={b.type} className="gap-1 p-4">
            <p className="text-muted-foreground text-xs font-medium">{b.label}</p>
            <p className="text-2xl font-semibold tabular-nums">
              {b.available === null ? b.used : b.available}
              {b.quota !== null && <span className="text-muted-foreground text-sm font-normal"> / {b.quota}</span>}
            </p>
            <p className="text-muted-foreground text-xs">
              {b.quota === null ? "days taken (deducted from salary)" : `available · ${b.used} used`}
              {b.pending ? ` · ${b.pending} pending` : ""}
            </p>
          </Card>
        ))}
      </div>
    </section>
  );
}

async function LeaveList({ searchParams }: { searchParams: Promise<SearchParamsRecord> }) {
  const user = await requireUser();
  const approver = hasPermission(user, "leave:approve");
  const sp = await searchParams;
  const params = parseListParams(sp, { sortable: LEAVE_SORTS, defaultSort: "fromDate" });
  const filters = {
    status: enumParam(sp, "status", LEAVE_STATUSES),
    type: enumParam(sp, "type", LEAVE_TYPES),
    employee: approver ? firstParam(sp, "employee") : undefined,
  };
  const [result, counts, employees] = await Promise.all([
    listLeaves(user, params, filters),
    leaveStatusCounts(user),
    approver ? employeeOptions("", true) : Promise.resolve([]),
  ]);
  const statusHref = (status?: string) => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) if (typeof v === "string" && k !== "status" && k !== "page") next.set(k, v);
    if (status) next.set("status", status);
    const q = next.toString();
    return `/accounts/leave${q ? `?${q}` : ""}`;
  };

  return (
    <ListView defaultSort="fromDate">
      <ViewTabs
        label="Leave status"
        active={filters.status ?? "all"}
        items={[
          { value: "all", label: "All", href: statusHref() },
          ...LEAVE_STATUSES.map((s) => ({ value: s, label: `${LEAVE_STATUS_LABELS[s]} (${counts[s]})`, href: statusHref(s) })),
        ]}
      />
      <ListToolbar
        searchPlaceholder="Search…"
        filters={[
          { key: "type", label: "Leave types", options: optionsOf(LEAVE_TYPES, LEAVE_TYPE_LABELS) },
          ...(approver ? [{ key: "employee", label: "Employees", options: employees.map((e) => ({ value: e.value, label: e.label })) }] : []),
        ]}
      />
      <ListBody>
        <DataCard>
          {result.rows.length === 0 ? (
            <EmptyState
              icon={CalendarOff}
              title={filters.status === "pending" ? "No pending requests" : "No leave requests"}
              description={approver ? "Requests from your team appear here for approval." : "Your leave requests appear here."}
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  {approver && <TableHead>Employee</TableHead>}
                  <TableHead>Type</TableHead>
                  <SortableHeader field="fromDate">Dates</SortableHeader>
                  <SortableHeader field="days" align="right">
                    Days
                  </SortableHeader>
                  <TableHead className="hidden lg:table-cell">Reason</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="w-10">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="stagger">
                {result.rows.map((l) => {
                  const period = l.fromDate === l.toDate ? formatDate(l.fromDate) : `${formatDate(l.fromDate)} – ${formatDate(l.toDate)}`;
                  return (
                    <TableRow key={l.id} className={cn(l.status === "pending" && approver && !l.isOwn && "bg-amber-50/40 dark:bg-amber-500/5")}>
                      {approver && (
                        <TableCell>
                          <span className="font-medium">{l.employeeName}</span>
                          <span className="text-muted-foreground block text-xs">
                            {l.employeeCode}
                            {l.isOwn ? " · you" : ""}
                          </span>
                        </TableCell>
                      )}
                      <TableCell className="whitespace-nowrap">{LEAVE_TYPE_LABELS[l.type]}</TableCell>
                      <TableCell className="whitespace-nowrap">
                        {period}
                        {l.halfDay && <span className="text-muted-foreground block text-xs">Half day</span>}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{l.days}</TableCell>
                      <TableCell className="text-muted-foreground hidden max-w-72 lg:table-cell">
                        <span className="line-clamp-2">{l.reason}</span>
                        {l.reviewNote && <span className="block text-xs">Note: {l.reviewNote}</span>}
                      </TableCell>
                      <TableCell>
                        <EnumBadge value={l.status} labels={LEAVE_STATUS_LABELS} tones={LEAVE_STATUS_TONES} />
                        {l.reviewedByName && <span className="text-muted-foreground block text-xs">by {l.reviewedByName}</span>}
                      </TableCell>
                      <TableCell>
                        <LeaveRowActions
                          leave={{ id: l.id, employeeName: l.employeeName, status: l.status, isOwn: l.isOwn, days: l.days, period }}
                          canApprove={approver}
                        />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </DataCard>
      </ListBody>
      {result.total > 0 && <ListPagination page={result.page} pageCount={result.pageCount} pageSize={result.pageSize} total={result.total} noun="requests" />}
    </ListView>
  );
}

export default function LeavePage(props: PageProps<"/accounts/leave">) {
  return (
    <>
      <PageHeader
        title="Leave Management"
        description="Apply for leave, track balances and approve requests. Approved leave is marked on attendance automatically."
        actions={
          <Suspense fallback={null}>
            <HeaderActions />
          </Suspense>
        }
      />
      <Suspense fallback={<CardsSkeleton />}>
        <Balances searchParams={props.searchParams} />
      </Suspense>
      <Suspense fallback={<TableSkeleton columns={6} />}>
        <LeaveList searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
