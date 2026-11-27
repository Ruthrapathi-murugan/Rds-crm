import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  Banknote,
  BadgeIndianRupee,
  CalendarCheck2,
  CalendarOff,
  Clock,
  FileWarning,
  HandCoins,
  Landmark,
  LineChart,
  PiggyBank,
  Scale,
  TrendingDown,
  TrendingUp,
  UserCheck,
  Users,
  Wallet,
} from "lucide-react";
import { BarsWithLineChart, GroupedBarChart, TrendLineChart } from "@/components/accounts-reports/charts";
import { PeriodFilter } from "@/components/accounts-reports/period-filter";
import { BarList } from "@/components/charts/charts";
import { EmptyState } from "@/components/common/empty-state";
import { PageHeader } from "@/components/common/page-header";
import { StatCard } from "@/components/common/stat-card";
import { EnumBadge, StatusBadge } from "@/components/common/status-badge";
import { CardsSkeleton } from "@/components/data-table/table-skeleton";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { isPeriod, resolvePeriod, type ResolvedPeriod } from "@/lib/accounts/period";
import { requireUser } from "@/lib/auth/current-user";
import { ATTENDANCE_STATUS_LABELS, LEAVE_TYPE_LABELS, SALARY_PAYMENT_STATUS_LABELS, type SalaryPaymentStatus } from "@/lib/constants";
import { formatMonthKey } from "@/lib/hr/calendar";
import { firstParam, type SearchParamsRecord } from "@/lib/list-params";
import { hasAnyPermission, hasPermission } from "@/lib/permissions";
import { ATTENDANCE_STATUS_TONES, SALARY_PAYMENT_STATUS_TONES } from "@/lib/status-tones";
import { cn } from "@/lib/utils";
import { formatDate, formatTime } from "@/lib/utils/date";
import { formatINR } from "@/lib/utils/money";
import { financialDashboard, hrOverview, myHrSummary } from "@/services/accounts/accounts-dashboard.service";
import { journalSourceHref } from "@/services/accounts/financial-reports.service";
import type { SessionUser } from "@/types";

export const metadata: Metadata = { title: "Accounts Dashboard" };

function periodFrom(sp: SearchParamsRecord): ResolvedPeriod {
  const p = firstParam(sp, "period");
  return resolvePeriod(isPeriod(p) ? p : "month", firstParam(sp, "date"));
}

async function HeaderActions({ searchParams }: { searchParams: Promise<SearchParamsRecord> }) {
  const user = await requireUser();
  if (!hasPermission(user, "accounts:read")) return null;
  const period = periodFrom(await searchParams);
  return <PeriodFilter period={period.period} anchor={period.anchor} label={period.label} />;
}

function SectionTitle({ title, description }: { title: string; description?: string }) {
  return (
    <div className="animate-fade-up flex flex-col gap-0.5">
      <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
      {description && <p className="text-muted-foreground text-sm">{description}</p>}
    </div>
  );
}

// ── Company finances (accounts:read) ─────────────────────────────────────

async function FinancialSection({ period }: { period: ResolvedPeriod }) {
  const d = await financialDashboard(period);
  const c = d.cards;
  const reportLink = (tab: string) => `/accounts/reports?tab=${tab}&from=${period.fromKey}&to=${period.toKey}`;
  const hasTrend = d.trend.some((t) => t.incomePaise || t.expensePaise);
  const hasCash = d.cashFlow.some((t) => t.inflowPaise || t.outflowPaise);
  const hasSalary = d.salary.some((s) => s.netPaise);

  return (
    <section className="flex flex-col gap-4" aria-labelledby="finance-heading">
      <SectionTitle title="Company finances" description={`${period.label} · from the general ledger`} />
      <div className="stagger grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard label="Total income" value={c.incomePaise} format="inr" icon={TrendingUp} accent="success" href={reportLink("income")} hint="Invoices issued + other income" />
        <StatCard label="Total expenses" value={c.expensePaise} format="inr" icon={TrendingDown} accent="warning" href={reportLink("expense")} hint="Including salaries and interest" />
        <StatCard
          label={c.netProfitPaise >= 0 ? "Net profit" : "Net loss"}
          value={c.netProfitPaise}
          format="inr"
          icon={Scale}
          accent={c.netProfitPaise >= 0 ? "success" : "danger"}
          href={reportLink("pnl")}
          hint="Income − expenses"
        />
        <StatCard label="Bank balance" value={c.bankBalancePaise} format="inr" icon={Landmark} accent="info" href="/accounts/banking" hint={`${c.bankAccounts} bank account${c.bankAccounts === 1 ? "" : "s"} · today`} />
        <StatCard label="Cash in hand" value={c.cashPaise} format="inr" icon={Wallet} accent="info" href="/accounts/banking" hint="Today" />
        <StatCard
          label="Pending client payments"
          value={c.pendingClientPaise}
          format="inr"
          icon={FileWarning}
          accent={c.pendingClientPaise ? "warning" : "success"}
          href="/accounts/billing"
          hint={`${c.pendingInvoices} unpaid invoice${c.pendingInvoices === 1 ? "" : "s"}${c.pendingIncomeCount ? ` · ${c.pendingIncomeCount} pending income` : ""}`}
        />
        <StatCard label="Staff salary" value={c.salaryExpensePaise} format="inr" icon={BadgeIndianRupee} href="/accounts/payroll" hint="Salary expense in this period" />
        <StatCard
          label="Pending salaries"
          value={c.pendingSalariesPaise}
          format="inr"
          icon={Clock}
          accent={c.pendingSalariesPaise ? "warning" : "success"}
          href="/accounts/payroll"
          hint={`${c.pendingPayslips} approved payslip${c.pendingPayslips === 1 ? "" : "s"} unpaid`}
        />
        <StatCard label="Funding received" value={c.fundingPaise} format="inr" icon={PiggyBank} href="/accounts/funding" hint={`${formatINR(c.fundingAllTimePaise)} all time · not income`} />
        <StatCard
          label="Outstanding loans"
          value={c.outstandingLoansPaise}
          format="inr"
          icon={HandCoins}
          accent={c.outstandingLoansPaise ? "danger" : "success"}
          href="/accounts/loans"
          hint={`${c.activeLoans} active loan${c.activeLoans === 1 ? "" : "s"}`}
        />
      </div>

      <div className="stagger grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Income vs expenses</CardTitle>
            <CardDescription>Per month, from the ledger</CardDescription>
          </CardHeader>
          <CardContent>
            {hasTrend ? (
              <GroupedBarChart
                label="Monthly income and expenses"
                series={[
                  { key: "incomePaise", label: "Income", color: "var(--chart-1)" },
                  { key: "expensePaise", label: "Expenses", color: "var(--chart-2)" },
                ]}
                data={d.trend.map((t) => ({ label: t.label, incomePaise: t.incomePaise, expensePaise: t.expensePaise }))}
              />
            ) : (
              <EmptyState icon={LineChart} title="No income or expenses yet" description="Issue invoices, record income or pay expenses to see the trend." />
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Profit &amp; loss</CardTitle>
            <CardDescription>Monthly net profit (below the dashed line is a loss)</CardDescription>
          </CardHeader>
          <CardContent>
            {hasTrend ? (
              <TrendLineChart
                label="Monthly profit or loss"
                series={{ key: "profitPaise", label: "Net profit", color: "var(--chart-1)" }}
                data={d.trend.map((t) => ({ label: t.label, profitPaise: t.profitPaise }))}
                height={280}
              />
            ) : (
              <EmptyState icon={Scale} title="No profit or loss yet" />
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Cash flow</CardTitle>
            <CardDescription>Money in and out of bank and cash accounts; transfers between them excluded</CardDescription>
          </CardHeader>
          <CardContent>
            {hasCash ? (
              <BarsWithLineChart
                label="Monthly cash flow"
                series={[
                  { key: "inflowPaise", label: "Money in", color: "var(--chart-1)" },
                  { key: "outflowPaise", label: "Money out", color: "var(--chart-2)" },
                  { key: "netPaise", label: "Net cash flow", color: "var(--chart-7)", kind: "line" },
                ]}
                data={d.cashFlow.map((m) => ({ label: m.label, inflowPaise: m.inflowPaise, outflowPaise: m.outflowPaise, netPaise: m.netPaise }))}
              />
            ) : (
              <EmptyState icon={Banknote} title="No cash movements yet" />
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Expenses by category</CardTitle>
            <CardDescription>{period.label}</CardDescription>
          </CardHeader>
          <CardContent>
            {d.expenseBreakdown.length ? (
              <BarList format="inr" seriesLabel="Expenses" data={d.expenseBreakdown.slice(0, 10).map((e) => ({ label: e.name, value: e.amountPaise }))} />
            ) : (
              <EmptyState icon={TrendingDown} title="No expenses in this period" />
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Monthly salary overview</CardTitle>
            <CardDescription>Approved payroll: net salary and amount paid</CardDescription>
          </CardHeader>
          <CardContent>
            {hasSalary ? (
              <GroupedBarChart
                label="Monthly salaries"
                series={[
                  { key: "netPaise", label: "Net payroll", color: "var(--chart-1)" },
                  { key: "paidPaise", label: "Paid", color: "var(--chart-3)" },
                ]}
                data={d.salary.map((s) => ({ label: s.label, netPaise: s.netPaise, paidPaise: s.paidPaise }))}
                height={240}
              />
            ) : (
              <EmptyState icon={BadgeIndianRupee} title="No approved payroll in these months" />
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-3">
            <div className="flex flex-col gap-1.5">
              <CardTitle>Recent transactions</CardTitle>
              <CardDescription>Latest ledger entries</CardDescription>
            </div>
            <Button asChild variant="outline" size="sm">
              <Link href="/accounts/reports?tab=daily">All</Link>
            </Button>
          </CardHeader>
          <CardContent>
            {d.recent.length === 0 ? (
              <EmptyState icon={Banknote} title="No transactions yet" />
            ) : (
              <ul className="stagger flex flex-col divide-y">
                {d.recent.map((e) => {
                  const href = journalSourceHref(e);
                  const body = (
                    <>
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate text-sm font-medium">{e.narration}</span>
                        <span className="text-muted-foreground truncate text-xs">
                          {formatDate(e.date)} · {e.entryNumber} · {e.sourceLabel}
                          {e.isReversal ? " · reversal" : ""}
                        </span>
                      </span>
                      <span className="shrink-0 text-sm font-semibold tabular-nums">{formatINR(e.totalPaise)}</span>
                    </>
                  );
                  return (
                    <li key={e.id}>
                      {href ? (
                        <Link href={href} className="hover:bg-muted/40 -mx-2 flex items-center justify-between gap-3 rounded-lg px-2 py-2.5 transition-colors">
                          {body}
                        </Link>
                      ) : (
                        <div className="flex items-center justify-between gap-3 py-2.5">{body}</div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      {d.balances.length > 0 && (
        <Card className="animate-fade-up">
          <CardHeader>
            <CardTitle>Bank &amp; cash accounts</CardTitle>
            <CardDescription>Current balances</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {d.balances.map((b) => (
              <Link key={b.id} href="/accounts/banking" className="hover-lift bg-muted/30 flex flex-col gap-1 rounded-xl border p-3">
                <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
                  {b.type === "cash" ? <Wallet className="size-3.5" aria-hidden="true" /> : <Landmark className="size-3.5" aria-hidden="true" />}
                  {b.type === "cash" ? "Cash" : b.bankName || "Bank"} {b.accountNumberMasked}
                </span>
                <span className="truncate text-sm font-medium">{b.name}</span>
                <span className={cn("text-lg font-semibold tabular-nums", b.balancePaise < 0 && "text-destructive")}>{formatINR(b.balancePaise)}</span>
              </Link>
            ))}
          </CardContent>
        </Card>
      )}
    </section>
  );
}

// ── People (HR manager / payroll) ────────────────────────────────────────

async function HrSection() {
  const now = new Date();
  const hr = await hrOverview(now);
  const dayNote = hr.today.holiday ? `Holiday: ${hr.today.holiday}` : hr.today.isWeeklyOff ? "Weekly off today" : null;
  return (
    <section className="flex flex-col gap-4" aria-label="People">
      <SectionTitle title="People" description={`Today, ${formatDate(now)}${dayNote ? ` · ${dayNote}` : ""}`} />
      <div className="stagger grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard label="Active employees" value={hr.activeEmployees} icon={Users} href="/accounts/employees" />
        <StatCard
          label="Present today"
          value={hr.today.present}
          icon={UserCheck}
          accent="success"
          href="/accounts/attendance"
          hint={`${hr.today.absent} absent · ${hr.today.onLeave} on leave · ${hr.today.notMarked} not marked`}
        />
        <StatCard label="Pending leave requests" value={hr.pendingLeave} icon={CalendarOff} accent={hr.pendingLeave ? "warning" : "success"} href="/accounts/leave" />
        <StatCard
          label={`Payroll · ${formatMonthKey(hr.payroll.month)}`}
          value={hr.payroll.generated}
          icon={BadgeIndianRupee}
          accent={hr.payroll.generated === 0 ? "warning" : "primary"}
          href="/accounts/payroll"
          hint={hr.payroll.generated ? `${hr.payroll.approved} approved · ${hr.payroll.drafts} draft` : "Not generated yet"}
        />
        <StatCard
          label="Outstanding advances"
          value={hr.advances.outstandingPaise}
          format="inr"
          icon={HandCoins}
          href="/accounts/advances"
          hint={`${hr.advances.count} being recovered${hr.advances.requested ? ` · ${hr.advances.requested} requested` : ""}`}
        />
      </div>
    </section>
  );
}

// ── My HR (self-service) ─────────────────────────────────────────────────

async function MyHrSection({ user, compact }: { user: SessionUser; compact: boolean }) {
  const now = new Date();
  const me = await myHrSummary(user, now);
  if (!me) {
    if (compact) return null;
    return (
      <Card className="animate-fade-up">
        <EmptyState
          icon={Users}
          title="Your login is not linked to an employee record"
          description="Ask HR to link your account in Employee Management to see your attendance, leave and payslips here."
        />
      </Card>
    );
  }
  const a = me.attendance;
  return (
    <section className="flex flex-col gap-4" aria-label="My HR">
      <SectionTitle title={compact ? "My HR" : `Hello, ${me.employee.fullName.split(" ")[0]}`} description={`${me.employee.designation} · ${me.employee.department} · ${me.employee.employeeCode}`} />
      <div className="stagger grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Today</CardTitle>
            <CardDescription>{formatDate(now)}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {me.today ? (
              <>
                <EnumBadge value={me.today.status} labels={ATTENDANCE_STATUS_LABELS} tones={ATTENDANCE_STATUS_TONES} />
                <p className="text-muted-foreground text-sm">
                  {me.today.checkInAt ? `Checked in ${formatTime(me.today.checkInAt)}` : "No check-in time"}
                  {me.today.checkOutAt ? ` · out ${formatTime(me.today.checkOutAt)}` : ""}
                </p>
              </>
            ) : (
              <StatusBadge tone="muted">Not marked yet</StatusBadge>
            )}
            <Button asChild size="sm" className="w-fit">
              <Link href="/accounts/attendance">
                <CalendarCheck2 className="size-4" aria-hidden="true" /> Attendance
              </Link>
            </Button>
            {a && (
              <dl className="mt-1 grid grid-cols-3 gap-2 text-center">
                {[
                  { label: "Present", value: a.presentDays },
                  { label: "Absent", value: a.absentDays },
                  { label: "Leave", value: a.paidLeaveDays + a.unpaidLeaveDays },
                ].map((x) => (
                  <div key={x.label} className="bg-muted/40 rounded-lg p-2">
                    <dt className="text-muted-foreground text-xs">{x.label}</dt>
                    <dd className="text-lg font-semibold tabular-nums">{x.value}</dd>
                  </div>
                ))}
              </dl>
            )}
            {a && (
              <p className="text-muted-foreground text-xs">
                {formatMonthKey(me.month)}: {a.workingDays} working days{a.lateDays ? ` · ${a.lateDays} late` : ""}
              </p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-3">
            <div className="flex flex-col gap-1.5">
              <CardTitle>Leave balance</CardTitle>
              <CardDescription>Leave year {me.leaveYear}</CardDescription>
            </div>
            <Button asChild variant="outline" size="sm">
              <Link href="/accounts/leave">Apply</Link>
            </Button>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {me.leaveBalance.map((l) => (
              <div key={l.type} className="flex flex-col gap-1">
                <div className="flex items-center justify-between text-sm">
                  <span>{LEAVE_TYPE_LABELS[l.type]}</span>
                  <span className="font-medium tabular-nums">
                    {l.remaining} <span className="text-muted-foreground font-normal">of {l.quota} left</span>
                  </span>
                </div>
                <div className="bg-muted h-1.5 overflow-hidden rounded-full" aria-hidden="true">
                  <div className="h-full rounded-full" style={{ width: `${l.quota ? (l.remaining / l.quota) * 100 : 0}%`, background: "var(--chart-1)" }} />
                </div>
              </div>
            ))}
            <p className="text-muted-foreground text-xs">
              {me.unpaidLeaveDays ? `${me.unpaidLeaveDays} unpaid leave day(s) taken · ` : ""}
              {me.pendingLeave} request{me.pendingLeave === 1 ? "" : "s"} awaiting approval
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Salary</CardTitle>
            <CardDescription>Your latest payslip</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {me.latestPayslip ? (
              <Link href="/accounts/payroll" className="hover-lift bg-muted/30 flex flex-col gap-1 rounded-xl border p-3">
                <span className="text-muted-foreground text-xs">{formatMonthKey(me.latestPayslip.month)}</span>
                <span className="text-xl font-semibold tabular-nums">{formatINR(me.latestPayslip.netPaise)}</span>
                <EnumBadge
                  value={me.latestPayslip.paymentStatus as SalaryPaymentStatus}
                  labels={SALARY_PAYMENT_STATUS_LABELS}
                  tones={SALARY_PAYMENT_STATUS_TONES}
                  className="w-fit"
                />
              </Link>
            ) : (
              <p className="text-muted-foreground text-sm">No approved payslips yet.</p>
            )}
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">Advance to repay</span>
              <span className="font-medium tabular-nums">{formatINR(me.outstandingAdvancePaise)}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline" size="sm">
                <Link href="/accounts/payroll">
                  <ArrowDownRight className="size-4" aria-hidden="true" /> Payslips
                </Link>
              </Button>
              <Button asChild variant="outline" size="sm">
                <Link href="/accounts/advances">
                  <ArrowUpRight className="size-4" aria-hidden="true" /> Request advance
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </section>
  );
}

async function Dashboard({ searchParams }: { searchParams: Promise<SearchParamsRecord> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const finance = hasPermission(user, "accounts:read");
  const people = hasAnyPermission(user, ["hr:read", "payroll:read"]);
  return (
    <div className="flex flex-col gap-8">
      {finance && <FinancialSection period={periodFrom(sp)} />}
      {people && <HrSection />}
      <MyHrSection user={user} compact={finance || people} />
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading">
      <CardsSkeleton count={5} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Skeleton className="h-80 rounded-2xl" />
        <Skeleton className="h-80 rounded-2xl" />
      </div>
    </div>
  );
}

export default function AccountsDashboardPage(props: PageProps<"/accounts">) {
  return (
    <>
      <PageHeader
        title="Accounts Dashboard"
        description="Company finances, people and your own HR summary in one place."
        actions={
          <Suspense fallback={null}>
            <HeaderActions searchParams={props.searchParams} />
          </Suspense>
        }
      />
      <Suspense fallback={<DashboardSkeleton />}>
        <Dashboard searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
