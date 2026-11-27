import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AlertTriangle, BookOpen, CheckCircle2, FileSpreadsheet } from "lucide-react";
import { ExportButtons } from "@/components/accounts-reports/export-buttons";
import { ParamSelect } from "@/components/accounts-reports/param-select";
import { BarList } from "@/components/charts/charts";
import { AccessDenied } from "@/components/common/access-denied";
import { EmptyState } from "@/components/common/empty-state";
import { MonthPicker } from "@/components/common/month-picker";
import { PageHeader } from "@/components/common/page-header";
import { StatCard } from "@/components/common/stat-card";
import { EnumBadge, StatusBadge } from "@/components/common/status-badge";
import { DataCard } from "@/components/data-table/data-card";
import { CardsSkeleton } from "@/components/data-table/table-skeleton";
import { RangePicker } from "@/components/reports/range-picker";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { REPORT_PERMISSIONS, type ReportKey } from "@/app/api/accounts/reports/report-exports";
import { requireUser } from "@/lib/auth/current-user";
import {
  FUNDING_STATUS_LABELS,
  LEDGER_ACCOUNT_TYPE_LABELS,
  LEDGER_ACCOUNT_TYPES,
  LOAN_STATUS_LABELS,
  PAYSLIP_STATUS_LABELS,
  SALARY_PAYMENT_STATUS_LABELS,
} from "@/lib/constants";
import { formatMonthKey, isMonthKey, monthKeyOf } from "@/lib/hr/calendar";
import { firstParam, type SearchParamsRecord } from "@/lib/list-params";
import { hasAnyPermission, type Permission } from "@/lib/permissions";
import { resolveReportRange } from "@/lib/report-range";
import { FUNDING_STATUS_TONES, LOAN_STATUS_TONES, PAYSLIP_STATUS_TONES, SALARY_PAYMENT_STATUS_TONES } from "@/lib/status-tones";
import { cn } from "@/lib/utils";
import { formatDate } from "@/lib/utils/date";
import { formatBasisPoints, formatINR } from "@/lib/utils/money";
import {
  attendanceReport,
  balanceSheet,
  cashFlowStatement,
  fundingReport,
  generalLedger,
  journalRegister,
  journalSourceHref,
  listLedgerAccounts,
  loanOutstandingReport,
  monthlyByAccountType,
  profitAndLoss,
  salaryReport,
  trialBalance,
  type StatementRow,
} from "@/services/accounts/financial-reports.service";
import { gstSummary } from "@/services/accounts/gst.service";
import { receivablesAging } from "@/services/report.service";

export const metadata: Metadata = { title: "Financial Reports" };

const TABS: { value: Exclude<ReportKey, "gst-rates" | "gst-b2b" | "gst-itc">; label: string; mode: "range" | "asOf" | "month" | "today" }[] = [
  { value: "pnl", label: "Profit & loss", mode: "range" },
  { value: "balance-sheet", label: "Balance sheet", mode: "asOf" },
  { value: "cashflow", label: "Cash flow", mode: "range" },
  { value: "trial-balance", label: "Trial balance", mode: "asOf" },
  { value: "ledger", label: "General ledger", mode: "range" },
  { value: "daily", label: "Daily transactions", mode: "range" },
  { value: "income", label: "Monthly income", mode: "range" },
  { value: "expense", label: "Monthly expenses", mode: "range" },
  { value: "salary", label: "Salaries", mode: "range" },
  { value: "attendance", label: "Attendance", mode: "month" },
  { value: "funding", label: "Funding", mode: "range" },
  { value: "loans", label: "Loans", mode: "today" },
  { value: "clients", label: "Client outstanding", mode: "today" },
  { value: "gst", label: "GST", mode: "range" },
];

type Range = ReturnType<typeof resolveReportRange>;
type TabProps = { range: Range; exportParams: Record<string, string | undefined>; sp: SearchParamsRecord };

const money = (paise: number) => <span className={cn("tabular-nums", paise < 0 && "text-destructive")}>{formatINR(paise)}</span>;
const head = "bg-muted/40 hover:bg-muted/40";

function ReportCard({
  title,
  description,
  report,
  exportParams,
  children,
  controls,
}: {
  title: string;
  description?: string;
  report: string;
  exportParams: Record<string, string | undefined>;
  children: React.ReactNode;
  controls?: React.ReactNode;
}) {
  return (
    <Card className="animate-fade-up">
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex flex-col gap-1.5">
          <CardTitle>{title}</CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
        </div>
        <ExportButtons report={report} params={exportParams} />
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {controls}
        {children}
      </CardContent>
    </Card>
  );
}

function BalanceCheck({ ok, okText, badText }: { ok: boolean; okText: string; badText: string }) {
  return ok ? (
    <p className="flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-400">
      <CheckCircle2 className="size-4" aria-hidden="true" /> {okText}
    </p>
  ) : (
    <p className="text-destructive flex items-center gap-2 text-sm">
      <AlertTriangle className="size-4" aria-hidden="true" /> {badText}
    </p>
  );
}

/** Two-column statement table with section headings and totals. */
function StatementTable({ sections, footer }: { sections: { title: string; rows: StatementRow[]; extra?: { label: string; amountPaise: number }[]; totalLabel: string; totalPaise: number }[]; footer?: { label: string; amountPaise: number }[] }) {
  return (
    <DataCard className="shadow-none">
      <Table>
        <TableHeader>
          <TableRow className={head}>
            <TableHead>Account</TableHead>
            <TableHead className="text-right">Amount</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sections.map((s) => (
            <SectionRows key={s.title} {...s} />
          ))}
        </TableBody>
        {footer && (
          <TableFooter>
            {footer.map((f) => (
              <TableRow key={f.label}>
                <TableCell className="font-semibold">{f.label}</TableCell>
                <TableCell className="text-right font-semibold">{money(f.amountPaise)}</TableCell>
              </TableRow>
            ))}
          </TableFooter>
        )}
      </Table>
    </DataCard>
  );
}

function SectionRows({ title, rows, extra = [], totalLabel, totalPaise }: { title: string; rows: StatementRow[]; extra?: { label: string; amountPaise: number }[]; totalLabel: string; totalPaise: number }) {
  return (
    <>
      <TableRow className="bg-primary/5 hover:bg-primary/5">
        <TableCell colSpan={2} className="text-xs font-semibold tracking-wide uppercase">
          {title}
        </TableCell>
      </TableRow>
      {rows.length === 0 && extra.length === 0 && (
        <TableRow>
          <TableCell colSpan={2} className="text-muted-foreground">
            Nothing recorded
          </TableCell>
        </TableRow>
      )}
      {rows.map((r) => (
        <TableRow key={r.id}>
          <TableCell className="pl-6">
            <Link href={`?tab=ledger&account=${r.id}`} className="hover:text-primary">
              <span className="text-muted-foreground mr-2 tabular-nums">{r.code}</span>
              {r.name}
            </Link>
          </TableCell>
          <TableCell className="text-right">{money(r.amountPaise)}</TableCell>
        </TableRow>
      ))}
      {extra.map((x) => (
        <TableRow key={x.label}>
          <TableCell className="pl-6 italic">{x.label}</TableCell>
          <TableCell className="text-right">{money(x.amountPaise)}</TableCell>
        </TableRow>
      ))}
      <TableRow>
        <TableCell className="font-medium">{totalLabel}</TableCell>
        <TableCell className="border-foreground/20 border-t text-right font-semibold">{money(totalPaise)}</TableCell>
      </TableRow>
    </>
  );
}

// ── Tabs ─────────────────────────────────────────────────────────────────

async function PnlTab({ range, exportParams }: TabProps) {
  const r = await profitAndLoss(range);
  return (
    <div className="stagger flex flex-col gap-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Income" value={r.incomePaise} format="inr" icon={FileSpreadsheet} accent="success" />
        <StatCard label="Expenses" value={r.expensePaise} format="inr" icon={FileSpreadsheet} accent="warning" />
        <StatCard label={r.netProfitPaise >= 0 ? "Net profit" : "Net loss"} value={r.netProfitPaise} format="inr" icon={FileSpreadsheet} accent={r.netProfitPaise >= 0 ? "success" : "danger"} />
      </div>
      <ReportCard title="Profit & Loss Statement" description={`${formatDate(range.from)} – ${formatDate(range.to)}. Funding and loans are never income.`} report="pnl" exportParams={exportParams}>
        <StatementTable
          sections={[
            { title: "Income", rows: r.income, totalLabel: "Total income", totalPaise: r.incomePaise },
            { title: "Expenses", rows: r.expenses, totalLabel: "Total expenses", totalPaise: r.expensePaise },
          ]}
          footer={[{ label: r.netProfitPaise >= 0 ? "Net profit" : "Net loss", amountPaise: r.netProfitPaise }]}
        />
      </ReportCard>
    </div>
  );
}

async function BalanceSheetTab({ range, exportParams }: TabProps) {
  const r = await balanceSheet(range.to);
  return (
    <ReportCard title="Balance Sheet" description={`As of ${formatDate(range.to)} (end of the selected period)`} report="balance-sheet" exportParams={exportParams}>
      <BalanceCheck ok={r.balanced} okText="Assets equal liabilities plus equity." badText={`Out of balance by ${formatINR(r.differencePaise)} — check manual journals.`} />
      <div className="grid gap-6 lg:grid-cols-2">
        <StatementTable sections={[{ title: "Assets", rows: r.assets, totalLabel: "Total assets", totalPaise: r.assetsPaise }]} />
        <StatementTable
          sections={[
            { title: "Liabilities", rows: r.liabilities, totalLabel: "Total liabilities", totalPaise: r.liabilitiesPaise },
            {
              title: "Equity",
              rows: r.equity,
              extra: [{ label: "Current earnings (profit not yet closed)", amountPaise: r.currentEarningsPaise }],
              totalLabel: "Total equity",
              totalPaise: r.equityPaise,
            },
          ]}
          footer={[{ label: "Liabilities + equity", amountPaise: r.liabilitiesPaise + r.equityPaise }]}
        />
      </div>
    </ReportCard>
  );
}

async function CashFlowTab({ range, exportParams }: TabProps) {
  const r = await cashFlowStatement(range);
  return (
    <ReportCard
      title="Cash Flow Statement"
      description="Cash and bank movements grouped by the account on the other side. Positive = received, negative = paid."
      report="cashflow"
      exportParams={exportParams}
    >
      <BalanceCheck ok={r.reconciled} okText="Opening balance + net change = closing balance." badText="Cash flow does not reconcile to the closing balance." />
      <DataCard className="shadow-none">
        <Table>
          <TableBody>
            <TableRow>
              <TableCell className="font-semibold">Opening cash &amp; bank balance</TableCell>
              <TableCell className="text-right font-semibold">{money(r.openingPaise)}</TableCell>
            </TableRow>
            {r.sections
              .filter((s) => s.section !== "opening" || s.rows.length)
              .map((s) => (
                <SectionRows key={s.section} title={s.label} rows={s.rows.map((x) => ({ ...x, key: null }))} totalLabel={`Net cash from ${s.label.toLowerCase()}`} totalPaise={s.totalPaise} />
              ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell className="font-semibold">Net change in cash</TableCell>
              <TableCell className="text-right font-semibold">{money(r.netChangePaise)}</TableCell>
            </TableRow>
            <TableRow>
              <TableCell className="font-semibold">Closing cash &amp; bank balance</TableCell>
              <TableCell className="text-right font-semibold">{money(r.closingPaise)}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </DataCard>
      {r.transfersPaise > 0 && <p className="text-muted-foreground text-xs">{formatINR(r.transfersPaise)} moved between your own accounts (excluded).</p>}
    </ReportCard>
  );
}

async function TrialBalanceTab({ range, exportParams }: TabProps) {
  const r = await trialBalance(range.to);
  return (
    <ReportCard title="Trial Balance" description={`Closing balances as of ${formatDate(range.to)}`} report="trial-balance" exportParams={exportParams}>
      <BalanceCheck ok={r.balanced} okText="Total debits equal total credits." badText="Debits and credits do not match." />
      {r.rows.length === 0 ? (
        <EmptyState icon={BookOpen} title="No ledger entries yet" />
      ) : (
        <DataCard className="shadow-none">
          <Table>
            <TableHeader>
              <TableRow className={head}>
                <TableHead>Code</TableHead>
                <TableHead>Account</TableHead>
                <TableHead className="hidden sm:table-cell">Type</TableHead>
                <TableHead className="text-right">Debit</TableHead>
                <TableHead className="text-right">Credit</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {r.rows.map((x) => (
                <TableRow key={x.id}>
                  <TableCell className="text-muted-foreground tabular-nums">{x.code}</TableCell>
                  <TableCell>
                    <Link href={`?tab=ledger&account=${x.id}`} className="hover:text-primary">
                      {x.name}
                    </Link>
                  </TableCell>
                  <TableCell className="text-muted-foreground hidden sm:table-cell">{LEDGER_ACCOUNT_TYPE_LABELS[x.type]}</TableCell>
                  <TableCell className="text-right tabular-nums">{x.debitPaise ? formatINR(x.debitPaise) : ""}</TableCell>
                  <TableCell className="text-right tabular-nums">{x.creditPaise ? formatINR(x.creditPaise) : ""}</TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell colSpan={2} className="font-semibold">
                  Total
                </TableCell>
                <TableCell className="hidden sm:table-cell" />
                <TableCell className="text-right font-semibold">{formatINR(r.debitPaise)}</TableCell>
                <TableCell className="text-right font-semibold">{formatINR(r.creditPaise)}</TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        </DataCard>
      )}
    </ReportCard>
  );
}

async function LedgerTab({ range, exportParams, sp }: TabProps) {
  const accounts = await listLedgerAccounts();
  const accountId = firstParam(sp, "account") ?? "";
  const ledger = accountId ? await generalLedger(accountId, range) : null;
  const picker = (
    <ParamSelect
      param="account"
      value={ledger ? accountId : ""}
      label="Ledger account"
      placeholder="Choose an account…"
      groups={LEDGER_ACCOUNT_TYPES.map((type) => ({
        label: LEDGER_ACCOUNT_TYPE_LABELS[type],
        options: accounts.filter((a) => a.type === type).map((a) => ({ value: a.id, label: `${a.code} · ${a.name}${a.isActive ? "" : " (inactive)"}` })),
      }))}
    />
  );
  if (!ledger) {
    return (
      <Card className="animate-fade-up">
        <CardHeader>
          <CardTitle>General Ledger</CardTitle>
          <CardDescription>Every posting to one account with its running balance</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {picker}
          <EmptyState icon={BookOpen} title="Choose an account" description="Pick a ledger account to see its transactions." />
        </CardContent>
      </Card>
    );
  }
  return (
    <ReportCard
      title={`General Ledger — ${ledger.account.code} ${ledger.account.name}`}
      description={`${formatDate(range.from)} – ${formatDate(range.to)} · balances shown as ${LEDGER_ACCOUNT_TYPE_LABELS[ledger.account.type].toLowerCase()} (normal side positive)`}
      report="ledger"
      exportParams={exportParams}
      controls={picker}
    >
      <DataCard className="shadow-none">
        <Table>
          <TableHeader>
            <TableRow className={head}>
              <TableHead>Date</TableHead>
              <TableHead>Narration</TableHead>
              <TableHead className="text-right">Debit</TableHead>
              <TableHead className="text-right">Credit</TableHead>
              <TableHead className="text-right">Balance</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell />
              <TableCell className="font-medium">Opening balance</TableCell>
              <TableCell />
              <TableCell />
              <TableCell className="text-right font-medium">{money(ledger.openingPaise)}</TableCell>
            </TableRow>
            {ledger.lines.map((l, i) => (
              <TableRow key={`${l.entryId}-${i}`}>
                <TableCell className="whitespace-nowrap">{formatDate(l.date)}</TableCell>
                <TableCell className="max-w-96">
                  <span className="block truncate">{l.narration}</span>
                  <span className="text-muted-foreground block truncate text-xs">
                    {l.entryNumber} · {l.sourceLabel}
                    {l.memo ? ` · ${l.memo}` : ""}
                  </span>
                </TableCell>
                <TableCell className="text-right tabular-nums">{l.debitPaise ? formatINR(l.debitPaise) : ""}</TableCell>
                <TableCell className="text-right tabular-nums">{l.creditPaise ? formatINR(l.creditPaise) : ""}</TableCell>
                <TableCell className="text-right">{money(l.balancePaise)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell />
              <TableCell className="font-semibold">Closing balance</TableCell>
              <TableCell className="text-right font-semibold">{formatINR(ledger.debitPaise)}</TableCell>
              <TableCell className="text-right font-semibold">{formatINR(ledger.creditPaise)}</TableCell>
              <TableCell className="text-right font-semibold">{money(ledger.closingPaise)}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </DataCard>
      {ledger.truncated && <p className="text-muted-foreground text-xs">Showing the first {ledger.lines.length} lines. Narrow the date range or export.</p>}
    </ReportCard>
  );
}

async function DailyTab({ range, exportParams }: TabProps) {
  const r = await journalRegister(range);
  return (
    <ReportCard
      title="Daily Transaction Report"
      description={`${r.total} ledger entr${r.total === 1 ? "y" : "ies"} from ${formatDate(range.from)} to ${formatDate(range.to)}. Choose “Custom dates” with the same from and to date for a single day.`}
      report="daily"
      exportParams={exportParams}
    >
      {r.entries.length === 0 ? (
        <EmptyState icon={BookOpen} title="No transactions in this period" />
      ) : (
        <ul className="flex flex-col gap-3">
          {r.entries.map((e) => {
            const href = journalSourceHref(e);
            return (
              <li key={e.id} className="rounded-xl border">
                <div className="bg-muted/30 flex flex-wrap items-center justify-between gap-2 rounded-t-xl border-b px-4 py-2">
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-sm font-medium">{e.narration}</span>
                    <span className="text-muted-foreground text-xs">
                      {formatDate(e.date)} · {e.entryNumber} ·{" "}
                      {href ? (
                        <Link href={href} className="hover:text-primary underline-offset-2 hover:underline">
                          {e.sourceLabel}
                        </Link>
                      ) : (
                        e.sourceLabel
                      )}
                    </span>
                  </span>
                  <span className="flex items-center gap-2">
                    {e.isReversal && <StatusBadge tone="warning">Reversal</StatusBadge>}
                    {e.reversed && <StatusBadge tone="muted">Reversed</StatusBadge>}
                    <span className="text-sm font-semibold tabular-nums">{formatINR(e.totalPaise)}</span>
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <tbody>
                      {e.lines.map((l, i) => (
                        <tr key={i} className="border-b last:border-0">
                          <td className={cn("px-4 py-1.5", l.creditPaise > 0 && "pl-10")}>
                            <span className="text-muted-foreground mr-2 tabular-nums">{l.accountCode}</span>
                            {l.accountName}
                            {l.memo && <span className="text-muted-foreground"> · {l.memo}</span>}
                          </td>
                          <td className="w-32 px-4 py-1.5 text-right tabular-nums">{l.debitPaise ? formatINR(l.debitPaise) : ""}</td>
                          <td className="w-32 px-4 py-1.5 text-right tabular-nums">{l.creditPaise ? formatINR(l.creditPaise) : ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {r.truncated && <p className="text-muted-foreground text-xs">Showing the first {r.entries.length} of {r.total} entries. Narrow the dates or export.</p>}
    </ReportCard>
  );
}

async function MonthlyTypeTab({ range, exportParams, type }: TabProps & { type: "income" | "expense" }) {
  const r = await monthlyByAccountType(type, range);
  const title = type === "income" ? "Monthly Income Report" : "Monthly Expense Report";
  return (
    <ReportCard
      title={title}
      description={type === "income" ? "Invoice revenue and other income by account and month" : "Expenses by category account and month (salaries and interest included)"}
      report={type}
      exportParams={exportParams}
    >
      {r.rows.length === 0 ? (
        <EmptyState icon={FileSpreadsheet} title={`No ${type} in this period`} />
      ) : (
        <>
          <BarList format="inr" seriesLabel={type === "income" ? "Income" : "Expenses"} data={[...r.rows].sort((a, b) => b.totalPaise - a.totalPaise).map((x) => ({ label: x.name, value: x.totalPaise }))} />
          <DataCard className="shadow-none">
            <Table>
              <TableHeader>
                <TableRow className={head}>
                  <TableHead className="bg-card sticky left-0">Account</TableHead>
                  {r.months.map((m) => (
                    <TableHead key={m.key} className="text-right whitespace-nowrap">
                      {m.label}
                    </TableHead>
                  ))}
                  <TableHead className="text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {r.rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="bg-card sticky left-0 whitespace-nowrap">{row.name}</TableCell>
                    {row.values.map((v, i) => (
                      <TableCell key={i} className="text-right tabular-nums">
                        {v ? formatINR(v) : "—"}
                      </TableCell>
                    ))}
                    <TableCell className="text-right font-medium">{money(row.totalPaise)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell className="bg-muted sticky left-0 font-semibold">Total</TableCell>
                  {r.monthTotals.map((v, i) => (
                    <TableCell key={i} className="text-right font-semibold tabular-nums">
                      {formatINR(v)}
                    </TableCell>
                  ))}
                  <TableCell className="text-right font-semibold">{money(r.totalPaise)}</TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </DataCard>
        </>
      )}
    </ReportCard>
  );
}

async function SalaryTab({ range, exportParams }: TabProps) {
  const r = await salaryReport(range);
  return (
    <ReportCard title="Employee Salary Report" description="Payslips for the months in this period (cancelled excluded)" report="salary" exportParams={exportParams}>
      {r.drafts > 0 && <p className="text-sm text-amber-700 dark:text-amber-400">{r.drafts} draft payslip(s) are included and may still change.</p>}
      {r.rows.length === 0 ? (
        <EmptyState icon={FileSpreadsheet} title="No payslips in this period" />
      ) : (
        <DataCard className="shadow-none">
          <Table>
            <TableHeader>
              <TableRow className={head}>
                <TableHead>Employee</TableHead>
                <TableHead>Month</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="hidden text-right md:table-cell">Gross</TableHead>
                <TableHead className="hidden text-right md:table-cell">Deductions</TableHead>
                <TableHead className="text-right">Net</TableHead>
                <TableHead className="hidden text-right lg:table-cell">Paid</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {r.rows.map((x) => (
                <TableRow key={x.id}>
                  <TableCell>
                    <span className="block font-medium">{x.employeeName}</span>
                    <span className="text-muted-foreground text-xs">
                      {x.employeeCode} · {x.payslipNumber}
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{formatMonthKey(x.month)}</TableCell>
                  <TableCell>
                    {x.status === "approved" ? (
                      <EnumBadge value={x.paymentStatus} labels={SALARY_PAYMENT_STATUS_LABELS} tones={SALARY_PAYMENT_STATUS_TONES} />
                    ) : (
                      <EnumBadge value={x.status} labels={PAYSLIP_STATUS_LABELS} tones={PAYSLIP_STATUS_TONES} />
                    )}
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums md:table-cell">{formatINR(x.grossPaise)}</TableCell>
                  <TableCell className="hidden text-right tabular-nums md:table-cell">{formatINR(x.deductionsPaise)}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{formatINR(x.netPaise)}</TableCell>
                  <TableCell className="hidden text-right tabular-nums lg:table-cell">{formatINR(x.paidPaise)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell colSpan={3} className="font-semibold">
                  Total
                </TableCell>
                <TableCell className="hidden text-right font-semibold md:table-cell">{formatINR(r.totals.grossPaise)}</TableCell>
                <TableCell className="hidden text-right font-semibold md:table-cell">{formatINR(r.totals.deductionsPaise)}</TableCell>
                <TableCell className="text-right font-semibold">{formatINR(r.totals.netPaise)}</TableCell>
                <TableCell className="hidden text-right font-semibold lg:table-cell">{formatINR(r.totals.paidPaise)}</TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        </DataCard>
      )}
    </ReportCard>
  );
}

async function AttendanceTab({ exportParams, sp }: TabProps) {
  const now = new Date();
  const monthParam = firstParam(sp, "month");
  const month = isMonthKey(monthParam) ? monthParam : monthKeyOf(now);
  const r = await attendanceReport(month, now);
  return (
    <ReportCard
      title="Attendance Report"
      description={`${formatMonthKey(month)} · unmarked past working days count as absent`}
      report="attendance"
      exportParams={{ ...exportParams, month }}
      controls={<MonthPicker month={month} max={monthKeyOf(now)} />}
    >
      {r.rows.length === 0 ? (
        <EmptyState icon={FileSpreadsheet} title="No employees in this month" />
      ) : (
        <DataCard className="shadow-none">
          <Table>
            <TableHeader>
              <TableRow className={head}>
                <TableHead>Employee</TableHead>
                <TableHead className="text-right">Working</TableHead>
                <TableHead className="text-right">Present</TableHead>
                <TableHead className="text-right">Absent</TableHead>
                <TableHead className="hidden text-right sm:table-cell">Half days</TableHead>
                <TableHead className="hidden text-right md:table-cell">Leave (paid / unpaid)</TableHead>
                <TableHead className="hidden text-right lg:table-cell">Late</TableHead>
                <TableHead className="hidden text-right lg:table-cell">Overtime</TableHead>
                <TableHead className="text-right">Payable</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {r.rows.map((x) => (
                <TableRow key={x.id}>
                  <TableCell>
                    <span className="block font-medium">{x.fullName}</span>
                    <span className="text-muted-foreground text-xs">
                      {x.employeeCode} · {x.department}
                    </span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{x.summary.workingDays - x.summary.notEmployedDays}</TableCell>
                  <TableCell className="text-right tabular-nums">{x.summary.presentDays}</TableCell>
                  <TableCell className={cn("text-right tabular-nums", x.summary.absentDays > 0 && "text-destructive")}>{x.summary.absentDays}</TableCell>
                  <TableCell className="hidden text-right tabular-nums sm:table-cell">{x.summary.halfDays}</TableCell>
                  <TableCell className="hidden text-right tabular-nums md:table-cell">
                    {x.summary.paidLeaveDays} / {x.summary.unpaidLeaveDays}
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums lg:table-cell">{x.summary.lateDays}</TableCell>
                  <TableCell className="hidden text-right tabular-nums lg:table-cell">{(x.summary.overtimeMinutes / 60).toFixed(1)} h</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{x.summary.payableDays}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </DataCard>
      )}
    </ReportCard>
  );
}

async function FundingTab({ range, exportParams }: TabProps) {
  const r = await fundingReport(range);
  return (
    <div className="stagger flex flex-col gap-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Funding received" value={r.totalPaise} format="inr" icon={FileSpreadsheet} />
        <StatCard label="Of which capital (equity)" value={r.capitalPaise} format="inr" icon={FileSpreadsheet} accent="success" />
        <StatCard label="Still to repay" value={r.outstandingPaise} format="inr" icon={FileSpreadsheet} accent={r.outstandingPaise ? "warning" : "success"} />
      </div>
      <ReportCard title="Funding Report" description="Funding is kept in its own ledger — capital or borrowings, never income." report="funding" exportParams={exportParams}>
        {r.rows.length === 0 ? (
          <EmptyState icon={FileSpreadsheet} title="No funding received in this period" />
        ) : (
          <>
            <BarList format="inr" seriesLabel="Funding" data={r.byType.map((t) => ({ label: t.label, value: t.amountPaise }))} />
            <DataCard className="shadow-none">
              <Table>
                <TableHeader>
                  <TableRow className={head}>
                    <TableHead>Funding</TableHead>
                    <TableHead className="hidden md:table-cell">Treated as</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead className="hidden text-right sm:table-cell">Outstanding</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {r.rows.map((x) => (
                    <TableRow key={x.id}>
                      <TableCell>
                        <span className="block font-medium">{x.investorName}</span>
                        <span className="text-muted-foreground text-xs">
                          {x.fundingNumber} · {x.typeLabel} · {formatDate(x.receivedAt)}
                          {x.interestRateBps ? ` · ${formatBasisPoints(x.interestRateBps)}` : ""}
                        </span>
                      </TableCell>
                      <TableCell className="text-muted-foreground hidden md:table-cell">{x.classification}</TableCell>
                      <TableCell className="text-right font-medium tabular-nums">{formatINR(x.amountPaise)}</TableCell>
                      <TableCell className="hidden text-right tabular-nums sm:table-cell">{x.outstandingPaise ? formatINR(x.outstandingPaise) : "—"}</TableCell>
                      <TableCell>
                        <EnumBadge value={x.status} labels={FUNDING_STATUS_LABELS} tones={FUNDING_STATUS_TONES} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </DataCard>
          </>
        )}
      </ReportCard>
    </div>
  );
}

async function LoansTab({ exportParams }: TabProps) {
  const r = await loanOutstandingReport(new Date());
  return (
    <div className="stagger flex flex-col gap-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Outstanding principal" value={r.outstandingPaise} format="inr" icon={FileSpreadsheet} accent={r.outstandingPaise ? "danger" : "success"} hint={`${r.activeCount} active loan(s)`} />
        <StatCard label="Monthly EMIs" value={r.monthlyEmiPaise} format="inr" icon={FileSpreadsheet} />
        <StatCard label="Interest paid to date" value={r.interestPaidPaise} format="inr" icon={FileSpreadsheet} accent="warning" />
      </div>
      <ReportCard title="Loan Outstanding Report" description="As of today" report="loans" exportParams={exportParams}>
        {r.rows.length === 0 ? (
          <EmptyState icon={FileSpreadsheet} title="No loans recorded" />
        ) : (
          <DataCard className="shadow-none">
            <Table>
              <TableHeader>
                <TableRow className={head}>
                  <TableHead>Loan</TableHead>
                  <TableHead className="hidden text-right md:table-cell">Principal</TableHead>
                  <TableHead className="hidden text-right sm:table-cell">EMI</TableHead>
                  <TableHead className="text-right">Outstanding</TableHead>
                  <TableHead className="hidden lg:table-cell">Next due</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {r.rows.map((x) => (
                  <TableRow key={x.id}>
                    <TableCell>
                      <Link href="/accounts/loans" className="hover:text-primary block font-medium">
                        {x.lenderName}
                      </Link>
                      <span className="text-muted-foreground text-xs">
                        {x.loanNumber} · {formatBasisPoints(x.interestRateBps)} · {x.installmentsPaid}/{x.tenureMonths} EMIs
                      </span>
                    </TableCell>
                    <TableCell className="hidden text-right tabular-nums md:table-cell">{formatINR(x.principalPaise)}</TableCell>
                    <TableCell className="hidden text-right tabular-nums sm:table-cell">{formatINR(x.emiPaise)}</TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{formatINR(x.outstandingPaise)}</TableCell>
                    <TableCell className={cn("hidden whitespace-nowrap lg:table-cell", x.nextDueOverdue && "text-destructive")}>
                      {x.nextDueDate ? formatDate(x.nextDueDate) : "—"}
                    </TableCell>
                    <TableCell>
                      <EnumBadge value={x.status} labels={LOAN_STATUS_LABELS} tones={LOAN_STATUS_TONES} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </DataCard>
        )}
      </ReportCard>
    </div>
  );
}

async function ClientsTab({ exportParams }: TabProps) {
  const { buckets, rows } = await receivablesAging();
  return (
    <div className="stagger flex flex-col gap-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        {buckets.map((b, i) => (
          <Card key={b.key} className={cn("gap-1 p-4", i > 0 && b.totalPaise > 0 && "border-red-200 dark:border-red-500/40")}>
            <p className="text-muted-foreground text-xs font-medium">{b.label}</p>
            <p className={cn("text-xl font-semibold tabular-nums", i > 0 && b.totalPaise > 0 && "text-destructive")}>{formatINR(b.totalPaise)}</p>
            <p className="text-muted-foreground text-xs">{b.count} invoice(s)</p>
          </Card>
        ))}
      </div>
      <ReportCard title="Client Outstanding Report" description="Issued invoices with a balance due, as of today" report="clients" exportParams={exportParams}>
        {rows.length === 0 ? (
          <EmptyState icon={CheckCircle2} title="Nothing outstanding" description="Every issued invoice is fully paid." />
        ) : (
          <DataCard className="shadow-none">
            <Table>
              <TableHeader>
                <TableRow className={head}>
                  <TableHead>Invoice</TableHead>
                  <TableHead>Client</TableHead>
                  <TableHead className="hidden sm:table-cell">Due</TableHead>
                  <TableHead className="text-right">Balance</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((x) => (
                  <TableRow key={x.id}>
                    <TableCell>
                      <Link href={`/invoices/${x.id}`} className="text-primary font-medium hover:underline">
                        {x.invoiceNumber}
                      </Link>
                    </TableCell>
                    <TableCell>{x.customerName}</TableCell>
                    <TableCell className={cn("hidden whitespace-nowrap sm:table-cell", x.daysOverdue > 0 && "text-destructive")}>
                      {formatDate(x.dueDate)}
                      {x.daysOverdue > 0 ? ` · ${x.daysOverdue}d overdue` : ""}
                    </TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{formatINR(x.balancePaise)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </DataCard>
        )}
      </ReportCard>
    </div>
  );
}

async function GstTab({ range, exportParams }: TabProps) {
  const r = await gstSummary(range);
  return (
    <ReportCard title="GST Summary" description="Output tax, input credit and net payable per month — full detail on the GST & Tax page" report="gst" exportParams={exportParams}>
      <DataCard className="shadow-none">
        <Table>
          <TableHeader>
            <TableRow className={head}>
              <TableHead>Month</TableHead>
              <TableHead className="text-right">Output tax</TableHead>
              <TableHead className="text-right">Input credit</TableHead>
              <TableHead className="text-right">Net payable</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {r.monthly.map((m) => (
              <TableRow key={m.month}>
                <TableCell>{m.label}</TableCell>
                <TableCell className="text-right tabular-nums">{formatINR(m.outputPaise)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatINR(m.inputPaise)}</TableCell>
                <TableCell className="text-right font-medium">{money(m.netPayablePaise)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell className="font-semibold">Total</TableCell>
              <TableCell className="text-right font-semibold">{formatINR(r.totals.outputPaise)}</TableCell>
              <TableCell className="text-right font-semibold">{formatINR(r.totals.inputPaise)}</TableCell>
              <TableCell className="text-right font-semibold">{money(r.totals.netPayablePaise)}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </DataCard>
      <Link href={`/accounts/gst?period=year&date=${range.toInput}`} className="text-primary text-sm font-medium hover:underline">
        Open GST &amp; Tax Management →
      </Link>
    </ReportCard>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────

async function Reports({ searchParams }: { searchParams: Promise<SearchParamsRecord> }) {
  const user = await requireUser();
  const allowed = TABS.filter((t) => hasAnyPermission(user, REPORT_PERMISSIONS[t.value] as readonly Permission[]));
  if (allowed.length === 0) return <AccessDenied />;
  const sp = await searchParams;
  const tabParam = firstParam(sp, "tab");
  const tab = allowed.find((t) => t.value === tabParam) ?? allowed[0];
  const range = resolveReportRange(sp);
  const exportParams = { from: range.fromInput, to: range.toInput, account: firstParam(sp, "account"), month: firstParam(sp, "month") };
  const query = (next: string) => {
    const params = new URLSearchParams();
    params.set("tab", next);
    if (range.preset) params.set("range", range.preset);
    else {
      params.set("from", range.fromInput);
      params.set("to", range.toInput);
    }
    return `/accounts/reports?${params.toString()}`;
  };
  const props: TabProps = { range, exportParams, sp };

  return (
    <div className="flex flex-col gap-6">
      <nav aria-label="Reports" className="animate-fade-up -mx-1 overflow-x-auto px-1">
        <ul className="bg-muted/60 inline-flex min-w-max gap-1 rounded-lg p-1">
          {allowed.map((t) => (
            <li key={t.value}>
              <Link
                href={query(t.value)}
                aria-current={t.value === tab.value ? "page" : undefined}
                className={cn(
                  "inline-flex rounded-md px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors",
                  "focus-visible:ring-ring/50 outline-none focus-visible:ring-[3px]",
                  t.value === tab.value ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground hover:bg-background/60",
                )}
              >
                {t.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {(tab.mode === "range" || tab.mode === "asOf") && (
        <div className="animate-fade-up flex flex-col gap-1">
          <RangePicker preset={range.preset} from={range.fromInput} to={range.toInput} />
          {tab.mode === "asOf" && <p className="text-muted-foreground text-xs">Balances are as of the last day of the selected period.</p>}
        </div>
      )}
      <Suspense key={`${tab.value}-${range.fromInput}-${range.toInput}`} fallback={<CardsSkeleton count={3} />}>
        {tab.value === "pnl" && <PnlTab {...props} />}
        {tab.value === "balance-sheet" && <BalanceSheetTab {...props} />}
        {tab.value === "cashflow" && <CashFlowTab {...props} />}
        {tab.value === "trial-balance" && <TrialBalanceTab {...props} />}
        {tab.value === "ledger" && <LedgerTab {...props} />}
        {tab.value === "daily" && <DailyTab {...props} />}
        {tab.value === "income" && <MonthlyTypeTab {...props} type="income" />}
        {tab.value === "expense" && <MonthlyTypeTab {...props} type="expense" />}
        {tab.value === "salary" && <SalaryTab {...props} />}
        {tab.value === "attendance" && <AttendanceTab {...props} />}
        {tab.value === "funding" && <FundingTab {...props} />}
        {tab.value === "loans" && <LoansTab {...props} />}
        {tab.value === "clients" && <ClientsTab {...props} />}
        {tab.value === "gst" && <GstTab {...props} />}
      </Suspense>
    </div>
  );
}

export default function AccountsReportsPage(props: PageProps<"/accounts/reports">) {
  return (
    <>
      <PageHeader
        title="Financial Reports"
        description="Statements, ledgers and registers from the double-entry ledger. Export any report to CSV, Excel or PDF."
      />
      <Suspense fallback={<CardsSkeleton count={3} />}>
        <Reports searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
