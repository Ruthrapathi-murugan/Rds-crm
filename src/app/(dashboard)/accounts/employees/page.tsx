import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { UserRoundCheck, UserRoundX, Users } from "lucide-react";
import { AccessDenied } from "@/components/common/access-denied";
import { EmptyState } from "@/components/common/empty-state";
import { PageHeader } from "@/components/common/page-header";
import { StatCard } from "@/components/common/stat-card";
import { EnumBadge, StatusBadge } from "@/components/common/status-badge";
import { DataCard } from "@/components/data-table/data-card";
import { ListPagination } from "@/components/data-table/list-pagination";
import { ListToolbar } from "@/components/data-table/list-toolbar";
import { ListBody, ListView } from "@/components/data-table/list-view";
import { SortableHeader } from "@/components/data-table/sortable-header";
import { CardsSkeleton, TableSkeleton } from "@/components/data-table/table-skeleton";
import { EmployeeAvatar } from "@/components/hr/employee-avatar";
import { NewEmployeeButton } from "@/components/hr/new-employee-button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireUser } from "@/lib/auth/current-user";
import { EMPLOYMENT_STATUS_LABELS, EMPLOYMENT_STATUSES, EMPLOYMENT_TYPE_LABELS, optionsOf } from "@/lib/constants";
import { enumParam, firstParam, parseListParams, type SearchParamsRecord } from "@/lib/list-params";
import { hasPermission } from "@/lib/permissions";
import { EMPLOYMENT_STATUS_TONES } from "@/lib/status-tones";
import { formatDate } from "@/lib/utils/date";
import { EMPLOYEE_SORTS, employeeCounts, employeeDepartments, listEmployees } from "@/services/hr/employee.service";

export const metadata: Metadata = { title: "Employees" };

async function HeaderActions() {
  const user = await requireUser();
  if (!hasPermission(user, "hr:write")) return null;
  return <NewEmployeeButton canEditSalary={hasPermission(user, "payroll:manage")} departments={await employeeDepartments()} />;
}

async function Summary() {
  const user = await requireUser();
  if (!hasPermission(user, "hr:read")) return null;
  const counts = await employeeCounts();
  return (
    <div className="stagger grid gap-4 sm:grid-cols-3">
      <StatCard label="Active employees" value={counts.active} icon={Users} />
      <StatCard label="Without a CRM login" value={counts.unlinked} icon={UserRoundCheck} accent="info" hint="Link logins for self-service attendance and payslips" />
      <StatCard label="Former employees" value={counts.inactive} icon={UserRoundX} accent="warning" />
    </div>
  );
}

async function EmployeeList({ searchParams }: { searchParams: Promise<SearchParamsRecord> }) {
  const user = await requireUser();
  if (!hasPermission(user, "hr:read")) return <AccessDenied />;
  const sp = await searchParams;
  const params = parseListParams(sp, { sortable: EMPLOYEE_SORTS, defaultSort: "fullName", defaultDir: "asc" });
  const department = firstParam(sp, "department");
  const filters = {
    status: enumParam(sp, "status", EMPLOYMENT_STATUSES),
    department: department || undefined,
    list: enumParam(sp, "list", ["active", "inactive", "all"] as const),
  };
  const [result, departments] = await Promise.all([listEmployees(user, params, filters), employeeDepartments()]);
  const hasFilters = Boolean(params.q || filters.status || filters.department);

  return (
    <ListView defaultSort="fullName" defaultDir="asc">
      <ListToolbar
        searchPlaceholder="Search name, ID, mobile, designation…"
        filters={[
          { key: "department", label: "Departments", options: departments.map((d) => ({ value: d, label: d })) },
          { key: "status", label: "Statuses", options: optionsOf(EMPLOYMENT_STATUSES, EMPLOYMENT_STATUS_LABELS) },
          {
            key: "list",
            label: "Active employees",
            options: [
              { value: "inactive", label: "Former employees" },
              { value: "all", label: "Everyone" },
            ],
          },
        ]}
      />
      <ListBody>
        <DataCard>
          {result.rows.length === 0 ? (
            <EmptyState
              icon={Users}
              title={hasFilters ? "No employees match your filters" : "No employees yet"}
              description={hasFilters ? "Try a different search or clear the filters." : "Add your team to manage attendance, leave and payroll."}
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <SortableHeader field="fullName">Employee</SortableHeader>
                  <TableHead className="hidden md:table-cell">Mobile</TableHead>
                  <SortableHeader field="department" className="hidden lg:table-cell">
                    Department
                  </SortableHeader>
                  <TableHead className="hidden xl:table-cell">Type</TableHead>
                  <SortableHeader field="joiningDate" className="hidden sm:table-cell">
                    Joined
                  </SortableHeader>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="stagger">
                {result.rows.map((e) => (
                  <TableRow key={e.id} className="group">
                    <TableCell className="max-w-72">
                      <Link href={`/accounts/employees/${e.id}`} className="flex items-center gap-3 outline-none">
                        <EmployeeAvatar name={e.fullName} photoId={e.photoId} />
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <span className="group-hover:text-primary truncate font-medium transition-colors">{e.fullName}</span>
                          <span className="text-muted-foreground truncate text-xs">
                            {e.employeeCode} · {e.designation}
                          </span>
                        </span>
                      </Link>
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap md:table-cell">
                      <a href={`tel:${e.mobile.replace(/\s/g, "")}`} className="hover:text-primary">
                        {e.mobile}
                      </a>
                    </TableCell>
                    <TableCell className="text-muted-foreground hidden lg:table-cell">{e.department}</TableCell>
                    <TableCell className="text-muted-foreground hidden xl:table-cell">{EMPLOYMENT_TYPE_LABELS[e.employmentType]}</TableCell>
                    <TableCell className="text-muted-foreground hidden whitespace-nowrap sm:table-cell">{formatDate(e.joiningDate)}</TableCell>
                    <TableCell>
                      <span className="flex flex-wrap gap-1.5">
                        <EnumBadge value={e.status} labels={EMPLOYMENT_STATUS_LABELS} tones={EMPLOYMENT_STATUS_TONES} />
                        {!e.linkedUser && e.isActive && <StatusBadge tone="muted">No login</StatusBadge>}
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </DataCard>
      </ListBody>
      {result.total > 0 && (
        <ListPagination page={result.page} pageCount={result.pageCount} pageSize={result.pageSize} total={result.total} noun="employees" />
      )}
    </ListView>
  );
}

export default function EmployeesPage(props: PageProps<"/accounts/employees">) {
  return (
    <>
      <PageHeader
        title="Employee Management"
        description="Staff records, salary structures, bank details and documents."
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
        <EmployeeList searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
