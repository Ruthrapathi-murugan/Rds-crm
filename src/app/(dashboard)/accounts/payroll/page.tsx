import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { BadgeIndianRupee, Clock4, Download, FileText, IndianRupee, Users, Wallet } from "lucide-react";
import { EmptyState } from "@/components/common/empty-state";
import { MonthPicker } from "@/components/common/month-picker";
import { PageHeader } from "@/components/common/page-header";
import { StatCard } from "@/components/common/stat-card";
import { EnumBadge } from "@/components/common/status-badge";
import { DataCard } from "@/components/data-table/data-card";
import { ListToolbar } from "@/components/data-table/list-toolbar";
import { ListBody, ListView } from "@/components/data-table/list-view";
import { CardsSkeleton, TableSkeleton } from "@/components/data-table/table-skeleton";
import { PayrollMonthActions } from "@/components/payroll/payroll-month-actions";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireUser } from "@/lib/auth/current-user";
import {
  optionsOf,
  PAYSLIP_STATUS_LABELS,
  PAYSLIP_STATUSES,
  SALARY_PAYMENT_STATUS_LABELS,
  SALARY_PAYMENT_STATUSES,
} from "@/lib/constants";
import { formatMonthKey, isMonthKey, monthKeyOf, shiftMonth } from "@/lib/hr/calendar";
import { enumParam, firstParam, type SearchParamsRecord } from "@/lib/list-params";
import { hasPermission } from "@/lib/permissions";
import { PAYSLIP_STATUS_TONES, SALARY_PAYMENT_STATUS_TONES } from "@/lib/status-tones";
import { formatINR, sumPaise } from "@/lib/utils/money";
import { ownPayslips, payrollMonth, type PayslipRow } from "@/services/hr/payroll.service";

export const metadata: Metadata = { title: "Salary & Payroll" };

function PayslipStatusCell({ row }: { row: PayslipRow }) {
  return row.status === "approved" ? (
    <EnumBadge value={row.paymentStatus} labels={SALARY_PAYMENT_STATUS_LABELS} tones={SALARY_PAYMENT_STATUS_TONES} />
  ) : (
    <EnumBadge value={row.status} labels={PAYSLIP_STATUS_LABELS} tones={PAYSLIP_STATUS_TONES} />
  );
}

/** Self-service: the signed-in employee's approved payslips. */
async function MyPayslips() {
  const user = await requireUser();
  const { linked, rows } = await ownPayslips(user);
  if (!linked) {
    return (
      <DataCard>
        <EmptyState
          icon={BadgeIndianRupee}
          title="Your login is not linked to an employee record"
          description="Ask HR to link your account to your employee profile to see your payslips."
        />
      </DataCard>
    );
  }
  return (
    <DataCard className="animate-fade-up">
      {rows.length === 0 ? (
        <EmptyState icon={FileText} title="No payslips yet" description="Your payslips appear here once payroll is approved." />
      ) : (
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              <TableHead>Month</TableHead>
              <TableHead className="hidden text-right sm:table-cell">Gross</TableHead>
              <TableHead className="text-right">Net salary</TableHead>
              <TableHead>Payment</TableHead>
              <TableHead className="w-10">
                <span className="sr-only">Download</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="stagger">
            {rows.map((row) => (
              <TableRow key={row.id} className="group">
                <TableCell>
                  <Link href={`/accounts/payroll/${row.id}`} className="group-hover:text-primary font-medium transition-colors">
                    {formatMonthKey(row.month)}
                  </Link>
                  <span className="text-muted-foreground block text-xs">{row.payslipNumber}</span>
                </TableCell>
                <TableCell className="hidden text-right sm:table-cell">{formatINR(row.grossEarningsPaise)}</TableCell>
                <TableCell className="text-right font-medium">{formatINR(row.netPaise)}</TableCell>
                <TableCell>
                  <PayslipStatusCell row={row} />
                </TableCell>
                <TableCell>
                  <Button asChild variant="ghost" size="icon-sm" aria-label={`Download ${formatMonthKey(row.month)} payslip`}>
                    <a href={`/api/hr/payroll/${row.id}/pdf`} download>
                      <Download className="size-4" />
                    </a>
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </DataCard>
  );
}

async function resolveMonth(searchParams: Promise<SearchParamsRecord>) {
  const sp = await searchParams;
  await connection();
  const current = monthKeyOf(new Date());
  const param = firstParam(sp, "month");
  const month = isMonthKey(param) && param <= current ? param : shiftMonth(current, -1);
  return { sp, month, current };
}

async function HeaderActions({ searchParams }: { searchParams: Promise<SearchParamsRecord> }) {
  const user = await requireUser();
  if (!hasPermission(user, "payroll:read")) return null;
  const { month, current } = await resolveMonth(searchParams);
  const { summary } = await payrollMonth(user, month);
  return (
    <>
      <MonthPicker month={month} max={current} />
      <PayrollMonthActions
        month={month}
        monthLabel={formatMonthKey(month)}
        draftCount={summary.draft}
        pendingPaise={summary.pendingPaise}
        can={{
          manage: hasPermission(user, "payroll:manage"),
          approve: hasPermission(user, "payroll:approve"),
          pay: hasPermission(user, "payroll:pay"),
        }}
      />
    </>
  );
}

async function PayrollContent({ searchParams }: { searchParams: Promise<SearchParamsRecord> }) {
  const user = await requireUser();
  if (!hasPermission(user, "payroll:read")) return <MyPayslips />;
  const { sp, month } = await resolveMonth(searchParams);
  const filters = {
    status: enumParam(sp, "status", PAYSLIP_STATUSES),
    paymentStatus: enumParam(sp, "payment", SALARY_PAYMENT_STATUSES),
    q: (firstParam(sp, "q") ?? "").trim().slice(0, 100),
  };
  const { rows, summary } = await payrollMonth(user, month, filters);
  const label = formatMonthKey(month);
  const hasFilters = Boolean(filters.status || filters.paymentStatus || filters.q);

  return (
    <div className="flex flex-col gap-6">
      <div className="stagger grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard
          label="Employees on payroll"
          value={summary.headcount}
          icon={Users}
          hint={summary.notGenerated ? `${summary.notGenerated} not generated yet` : `${summary.draft} draft · ${summary.approved} approved`}
          accent={summary.notGenerated ? "warning" : "primary"}
        />
        <StatCard label="Gross earnings" value={summary.grossPaise} format="inr" icon={BadgeIndianRupee} accent="info" hint={label} />
        <StatCard label="Net salary" value={summary.netPaise} format="inr" icon={IndianRupee} hint={`Deductions ${formatINR(summary.deductionsPaise)}`} />
        <StatCard label="Paid" value={summary.paidPaise} format="inr" icon={Wallet} accent="success" />
        <StatCard label="Pending salaries" value={summary.pendingPaise} format="inr" icon={Clock4} accent={summary.pendingPaise ? "danger" : "success"} hint="Approved, not yet paid" />
      </div>

      <ListView>
        <ListToolbar
          searchPlaceholder="Search employee, code, department…"
          filters={[
            { key: "status", label: "Payslip statuses", options: optionsOf(PAYSLIP_STATUSES, PAYSLIP_STATUS_LABELS) },
            { key: "payment", label: "Payment statuses", options: optionsOf(SALARY_PAYMENT_STATUSES, SALARY_PAYMENT_STATUS_LABELS) },
          ]}
        />
        <ListBody>
          <DataCard>
            {rows.length === 0 ? (
              <EmptyState
                icon={BadgeIndianRupee}
                title={hasFilters ? "No payslips match your filters" : `No payroll for ${label} yet`}
                description={
                  hasFilters
                    ? "Try a different search or clear the filters."
                    : "Generate payroll to create draft payslips from salary structures and attendance."
                }
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/40 hover:bg-muted/40">
                    <TableHead>Employee</TableHead>
                    <TableHead className="hidden lg:table-cell">Department</TableHead>
                    <TableHead className="hidden text-right md:table-cell">Payable days</TableHead>
                    <TableHead className="hidden text-right sm:table-cell">Gross</TableHead>
                    <TableHead className="hidden text-right lg:table-cell">Deductions</TableHead>
                    <TableHead className="text-right">Net</TableHead>
                    <TableHead className="hidden text-right md:table-cell">Paid</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody className="stagger">
                  {rows.map((row) => (
                    <TableRow key={row.id} className="group">
                      <TableCell className="max-w-64">
                        <Link href={`/accounts/payroll/${row.id}`} className="flex flex-col gap-0.5 outline-none">
                          <span className="group-hover:text-primary truncate font-medium transition-colors">{row.employeeName}</span>
                          <span className="text-muted-foreground truncate text-xs">
                            {row.employeeCode} · {row.designation}
                          </span>
                        </Link>
                      </TableCell>
                      <TableCell className="text-muted-foreground hidden lg:table-cell">{row.department}</TableCell>
                      <TableCell className="hidden text-right tabular-nums md:table-cell">
                        {row.payableDays} / {row.workingDays}
                      </TableCell>
                      <TableCell className="hidden text-right whitespace-nowrap sm:table-cell">{formatINR(row.grossEarningsPaise)}</TableCell>
                      <TableCell className="text-muted-foreground hidden text-right whitespace-nowrap lg:table-cell">
                        {formatINR(row.totalDeductionsPaise)}
                      </TableCell>
                      <TableCell className="text-right font-medium whitespace-nowrap">{formatINR(row.netPaise)}</TableCell>
                      <TableCell className="hidden text-right whitespace-nowrap md:table-cell">{formatINR(row.paidPaise)}</TableCell>
                      <TableCell>
                        <PayslipStatusCell row={row} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                <TableFooter>
                  <TableRow>
                    <TableCell className="font-semibold">Total ({rows.length})</TableCell>
                    <TableCell className="hidden lg:table-cell" />
                    <TableCell className="hidden md:table-cell" />
                    <TableCell className="hidden text-right font-semibold sm:table-cell">{formatINR(sumPaise(rows.map((r) => r.grossEarningsPaise)))}</TableCell>
                    <TableCell className="hidden text-right lg:table-cell">{formatINR(sumPaise(rows.map((r) => r.totalDeductionsPaise)))}</TableCell>
                    <TableCell className="text-right font-semibold">{formatINR(sumPaise(rows.map((r) => r.netPaise)))}</TableCell>
                    <TableCell className="hidden text-right md:table-cell">{formatINR(sumPaise(rows.map((r) => r.paidPaise)))}</TableCell>
                    <TableCell />
                  </TableRow>
                </TableFooter>
              </Table>
            )}
          </DataCard>
        </ListBody>
      </ListView>
    </div>
  );
}

async function Description() {
  const user = await requireUser();
  return hasPermission(user, "payroll:read")
    ? "Generate, approve and pay monthly salaries. Net = basic + allowances + incentives + bonus + overtime − deductions − advances."
    : "Your monthly payslips.";
}

export default function PayrollPage(props: PageProps<"/accounts/payroll">) {
  return (
    <>
      <PageHeader
        title="Salary & Payroll"
        description={
          <Suspense fallback={null}>
            <Description />
          </Suspense>
        }
        actions={
          <Suspense fallback={null}>
            <HeaderActions searchParams={props.searchParams} />
          </Suspense>
        }
      />
      <Suspense
        fallback={
          <div className="flex flex-col gap-6">
            <CardsSkeleton count={5} />
            <TableSkeleton columns={7} />
          </div>
        }
      >
        <PayrollContent searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
