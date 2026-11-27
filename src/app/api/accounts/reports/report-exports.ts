import "server-only";
import {
  ATTENDANCE_STATUS_LABELS,
  FUNDING_STATUS_LABELS,
  LOAN_STATUS_LABELS,
  PAYSLIP_STATUS_LABELS,
  SALARY_PAYMENT_STATUS_LABELS,
} from "@/lib/constants";
import { formatMonthKey } from "@/lib/hr/calendar";
import type { Permission } from "@/lib/permissions";
import { formatDate } from "@/lib/utils/date";
import { formatBasisPoints, formatINR } from "@/lib/utils/money";
import {
  attendanceReport,
  balanceSheet,
  cashFlowStatement,
  fundingReport,
  generalLedger,
  journalRegister,
  loanOutstandingReport,
  monthlyByAccountType,
  profitAndLoss,
  salaryReport,
  trialBalance,
} from "@/services/accounts/financial-reports.service";
import { gstSummary } from "@/services/accounts/gst.service";
import type { ExportCell, ExportRow, ExportTable } from "@/services/export.service";
import { receivablesAging } from "@/services/report.service";

export const REPORT_KEYS = [
  "daily",
  "income",
  "expense",
  "pnl",
  "cashflow",
  "balance-sheet",
  "trial-balance",
  "ledger",
  "salary",
  "attendance",
  "funding",
  "loans",
  "clients",
  "gst",
  "gst-rates",
  "gst-b2b",
  "gst-itc",
] as const;
export type ReportKey = (typeof REPORT_KEYS)[number];

const FINANCIAL: readonly Permission[] = ["accounts:read"];

/** Any one of these permissions may export the report. */
export const REPORT_PERMISSIONS: Record<ReportKey, readonly Permission[]> = {
  daily: FINANCIAL,
  income: FINANCIAL,
  expense: FINANCIAL,
  pnl: FINANCIAL,
  cashflow: FINANCIAL,
  "balance-sheet": FINANCIAL,
  "trial-balance": FINANCIAL,
  ledger: FINANCIAL,
  salary: ["payroll:read"],
  attendance: ["attendance:manage", "hr:read"],
  funding: FINANCIAL,
  loans: FINANCIAL,
  clients: FINANCIAL,
  gst: FINANCIAL,
  "gst-rates": FINANCIAL,
  "gst-b2b": FINANCIAL,
  "gst-itc": FINANCIAL,
};

export type ReportParams = { from: Date; to: Date; fromKey: string; toKey: string; account?: string; month: string };

const heading = (label: string): ExportRow => ({ cells: [label], emphasis: "heading" });
const total = (cells: ExportCell[]): ExportRow => ({ cells, emphasis: "total" });

/** Builds the export table for a report, or null when it has nothing to show (e.g. unknown ledger account). */
export async function buildReportTable(report: ReportKey, p: ReportParams): Promise<ExportTable | null> {
  const period = `${formatDate(p.from)} to ${formatDate(p.to)}`;
  const suffix = `${p.fromKey}_to_${p.toKey}`;
  const range = { from: p.from, to: p.to };

  switch (report) {
    case "daily": {
      const r = await journalRegister(range, 5000);
      return {
        filename: `transactions_${suffix}`,
        title: "Daily Transaction Report",
        subtitle: period,
        columns: [
          { header: "Date", kind: "date" },
          { header: "Entry" },
          { header: "Source" },
          { header: "Account", width: 2 },
          { header: "Narration", width: 3 },
          { header: "Debit", kind: "money" },
          { header: "Credit", kind: "money" },
        ],
        rows: [
          ...r.entries.flatMap((e) =>
            e.lines.map((l, i) => [
              i === 0 ? e.date : null,
              i === 0 ? e.entryNumber : null,
              i === 0 ? e.sourceLabel : null,
              `${l.accountCode} ${l.accountName}`,
              i === 0 ? e.narration : l.memo,
              l.debitPaise || null,
              l.creditPaise || null,
            ]),
          ),
          total(["Total", null, null, null, `${r.entries.length} entries`, r.totalPaise, r.totalPaise]),
        ],
        notes: r.truncated ? [`Only the first ${r.entries.length} of ${r.total} entries are included. Narrow the date range.`] : [],
      };
    }
    case "income":
    case "expense": {
      const r = await monthlyByAccountType(report, range);
      return {
        filename: `${report}_by_month_${suffix}`,
        title: report === "income" ? "Monthly Income Report" : "Monthly Expense Report",
        subtitle: period,
        columns: [{ header: "Account", width: 2 }, ...r.months.map((m) => ({ header: m.label, kind: "money" as const })), { header: "Total", kind: "money" }],
        rows: [
          ...r.rows.map((row) => [`${row.code} ${row.name}`, ...row.values, row.totalPaise]),
          total(["Total", ...r.monthTotals, r.totalPaise]),
        ],
      };
    }
    case "pnl": {
      const r = await profitAndLoss(range);
      return {
        filename: `profit_and_loss_${suffix}`,
        title: "Profit & Loss Statement",
        subtitle: period,
        columns: [{ header: "Account", width: 3 }, { header: "Amount", kind: "money" }],
        rows: [
          heading("Income"),
          ...r.income.map((x) => [`${x.code} ${x.name}`, x.amountPaise]),
          total(["Total income", r.incomePaise]),
          heading("Expenses"),
          ...r.expenses.map((x) => [`${x.code} ${x.name}`, x.amountPaise]),
          total(["Total expenses", r.expensePaise]),
          total([r.netProfitPaise >= 0 ? "Net profit" : "Net loss", r.netProfitPaise]),
        ],
        summary: [
          { label: "Income", value: formatINR(r.incomePaise) },
          { label: "Expenses", value: formatINR(r.expensePaise) },
          { label: "Net profit / loss", value: formatINR(r.netProfitPaise) },
        ],
        notes: ["Funding, capital and loans are not income and never appear here."],
      };
    }
    case "cashflow": {
      const r = await cashFlowStatement(range);
      return {
        filename: `cash_flow_${suffix}`,
        title: "Cash Flow Statement",
        subtitle: period,
        columns: [{ header: "Item", width: 3 }, { header: "Amount", kind: "money" }],
        rows: [
          total(["Opening cash and bank balance", r.openingPaise]),
          ...r.sections.flatMap((s) =>
            s.rows.length || s.section !== "opening"
              ? [heading(s.label), ...s.rows.map((x) => [`${x.code} ${x.name}`, x.amountPaise] as ExportRow), total([`Net cash from ${s.label.toLowerCase()}`, s.totalPaise])]
              : [],
          ),
          total(["Net change in cash", r.netChangePaise]),
          total(["Closing cash and bank balance", r.closingPaise]),
        ],
        notes: ["Positive amounts are cash received; negative amounts are cash paid. Transfers between your own accounts are excluded."],
      };
    }
    case "balance-sheet": {
      const r = await balanceSheet(p.to);
      return {
        filename: `balance_sheet_${p.toKey}`,
        title: "Balance Sheet",
        subtitle: `As of ${formatDate(p.to)}`,
        columns: [{ header: "Account", width: 3 }, { header: "Amount", kind: "money" }],
        rows: [
          heading("Assets"),
          ...r.assets.map((x) => [`${x.code} ${x.name}`, x.amountPaise]),
          total(["Total assets", r.assetsPaise]),
          heading("Liabilities"),
          ...r.liabilities.map((x) => [`${x.code} ${x.name}`, x.amountPaise]),
          total(["Total liabilities", r.liabilitiesPaise]),
          heading("Equity"),
          ...r.equity.map((x) => [`${x.code} ${x.name}`, x.amountPaise]),
          ["Current earnings (profit not yet closed)", r.currentEarningsPaise],
          total(["Total equity", r.equityPaise]),
          total(["Total liabilities and equity", r.liabilitiesPaise + r.equityPaise]),
        ],
        notes: [r.balanced ? "Assets equal liabilities plus equity." : `Out of balance by ${formatINR(r.differencePaise)}.`],
      };
    }
    case "trial-balance": {
      const r = await trialBalance(p.to);
      return {
        filename: `trial_balance_${p.toKey}`,
        title: "Trial Balance",
        subtitle: `As of ${formatDate(p.to)}`,
        columns: [{ header: "Code" }, { header: "Account", width: 3 }, { header: "Type" }, { header: "Debit", kind: "money" }, { header: "Credit", kind: "money" }],
        rows: [...r.rows.map((x) => [x.code, x.name, x.type, x.debitPaise || null, x.creditPaise || null]), total(["", "Total", "", r.debitPaise, r.creditPaise])],
      };
    }
    case "ledger": {
      if (!p.account) return null;
      const r = await generalLedger(p.account, range, 10_000);
      if (!r) return null;
      return {
        filename: `ledger_${r.account.code}_${suffix}`,
        title: `General Ledger — ${r.account.code} ${r.account.name}`,
        subtitle: period,
        columns: [
          { header: "Date", kind: "date" },
          { header: "Entry" },
          { header: "Narration", width: 3 },
          { header: "Debit", kind: "money" },
          { header: "Credit", kind: "money" },
          { header: "Balance", kind: "money" },
        ],
        rows: [
          total([null, null, "Opening balance", null, null, r.openingPaise]),
          ...r.lines.map((l) => [l.date, l.entryNumber, l.memo ? `${l.narration} — ${l.memo}` : l.narration, l.debitPaise || null, l.creditPaise || null, l.balancePaise]),
          total([null, null, "Closing balance", r.debitPaise, r.creditPaise, r.closingPaise]),
        ],
      };
    }
    case "salary": {
      const r = await salaryReport(range);
      return {
        filename: `salary_report_${suffix}`,
        title: "Employee Salary Report",
        subtitle: period,
        columns: [
          { header: "Month" },
          { header: "Employee", width: 2 },
          { header: "Payslip" },
          { header: "Status" },
          { header: "Payable days", kind: "number" },
          { header: "Gross", kind: "money" },
          { header: "Deductions", kind: "money" },
          { header: "Net", kind: "money" },
          { header: "Paid", kind: "money" },
          { header: "Balance", kind: "money" },
        ],
        rows: [
          ...r.rows.map((x) => [
            formatMonthKey(x.month),
            `${x.employeeName} (${x.employeeCode})`,
            x.payslipNumber,
            x.status === "approved" ? SALARY_PAYMENT_STATUS_LABELS[x.paymentStatus] : PAYSLIP_STATUS_LABELS[x.status],
            x.payableDays,
            x.grossPaise,
            x.deductionsPaise,
            x.netPaise,
            x.paidPaise,
            x.balancePaise,
          ]),
          total(["Total", null, null, null, null, r.totals.grossPaise, r.totals.deductionsPaise, r.totals.netPaise, r.totals.paidPaise, r.totals.balancePaise]),
        ],
      };
    }
    case "attendance": {
      const r = await attendanceReport(p.month);
      return {
        filename: `attendance_${p.month}`,
        title: "Attendance Report",
        subtitle: formatMonthKey(p.month),
        columns: [
          { header: "Employee", width: 2 },
          { header: "Working days", kind: "number" },
          { header: ATTENDANCE_STATUS_LABELS.present, kind: "number" },
          { header: "Half days", kind: "number" },
          { header: ATTENDANCE_STATUS_LABELS.absent, kind: "number" },
          { header: "Paid leave", kind: "number" },
          { header: "Unpaid leave", kind: "number" },
          { header: "Late days", kind: "number" },
          { header: "Overtime (h)", kind: "number" },
          { header: "Payable days", kind: "number" },
        ],
        rows: r.rows.map((x) => [
          `${x.fullName} (${x.employeeCode})`,
          x.summary.workingDays - x.summary.notEmployedDays,
          x.summary.presentDays,
          x.summary.halfDays,
          x.summary.absentDays,
          x.summary.paidLeaveDays,
          x.summary.unpaidLeaveDays,
          x.summary.lateDays,
          Math.round((x.summary.overtimeMinutes / 60) * 10) / 10,
          x.summary.payableDays,
        ]),
      };
    }
    case "funding": {
      const r = await fundingReport(range);
      return {
        filename: `funding_${suffix}`,
        title: "Funding Report",
        subtitle: period,
        columns: [
          { header: "Date", kind: "date" },
          { header: "Funding no." },
          { header: "Type" },
          { header: "Investor / lender", width: 2 },
          { header: "Treated as" },
          { header: "Interest", kind: "percent" },
          { header: "Amount", kind: "money" },
          { header: "Outstanding", kind: "money" },
          { header: "Status" },
        ],
        rows: [
          ...r.rows.map((x) => [x.receivedAt, x.fundingNumber, x.typeLabel, x.investorName, x.classification, x.interestRateBps || null, x.amountPaise, x.outstandingPaise, FUNDING_STATUS_LABELS[x.status]]),
          total(["Total", null, null, null, null, null, r.totalPaise, r.outstandingPaise, null]),
        ],
        notes: ["Funding is recorded in equity (capital) or liabilities (repayable / loans) — never as income."],
      };
    }
    case "loans": {
      const r = await loanOutstandingReport();
      return {
        filename: `loans_outstanding_${p.toKey}`,
        title: "Loan Outstanding Report",
        subtitle: `As of ${formatDate(new Date())}`,
        columns: [
          { header: "Loan" },
          { header: "Lender", width: 2 },
          { header: "Rate", kind: "percent" },
          { header: "Principal", kind: "money" },
          { header: "EMI", kind: "money" },
          { header: "Paid EMIs", kind: "number" },
          { header: "Principal repaid", kind: "money" },
          { header: "Interest paid", kind: "money" },
          { header: "Outstanding", kind: "money" },
          { header: "Next due", kind: "date" },
          { header: "Status" },
        ],
        rows: [
          ...r.rows.map((x) => [
            x.loanNumber,
            x.lenderName,
            x.interestRateBps,
            x.principalPaise,
            x.emiPaise,
            x.installmentsPaid,
            x.principalRepaidPaise,
            x.interestPaidPaise,
            x.outstandingPaise,
            x.nextDueDate,
            LOAN_STATUS_LABELS[x.status],
          ]),
          total(["Total", null, null, null, r.monthlyEmiPaise, null, null, r.interestPaidPaise, r.outstandingPaise, null, null]),
        ],
      };
    }
    case "clients": {
      const r = await receivablesAging();
      return {
        filename: `client_outstanding_${p.toKey}`,
        title: "Client Outstanding Report",
        subtitle: `As of ${formatDate(new Date())}`,
        columns: [
          { header: "Invoice" },
          { header: "Client", width: 2 },
          { header: "Invoice date", kind: "date" },
          { header: "Due date", kind: "date" },
          { header: "Days overdue", kind: "number" },
          { header: "Total", kind: "money" },
          { header: "Balance", kind: "money" },
        ],
        rows: [
          ...r.rows.map((x) => [x.invoiceNumber, x.customerName, x.issueDate, x.dueDate, x.daysOverdue, x.totalPaise, x.balancePaise]),
          total(["Total", null, null, null, null, null, r.rows.reduce((s, x) => s + x.balancePaise, 0)]),
        ],
        summary: r.buckets.map((b) => ({ label: b.label, value: formatINR(b.totalPaise) })),
      };
    }
    case "gst":
    case "gst-rates":
    case "gst-b2b":
    case "gst-itc": {
      const r = await gstSummary(range);
      const notes = ["Working summary for preparing returns. File GSTR-1 and GSTR-3B on the GST portal."];
      if (report === "gst") {
        return {
          filename: `gst_summary_${suffix}`,
          title: "GST Summary",
          subtitle: period,
          columns: [
            { header: "Month" },
            { header: "CGST", kind: "money" },
            { header: "SGST", kind: "money" },
            { header: "IGST", kind: "money" },
            { header: "Output tax", kind: "money" },
            { header: "Input credit", kind: "money" },
            { header: "Net payable", kind: "money" },
          ],
          rows: [
            ...r.monthly.map((m) => [m.label, m.cgstPaise, m.sgstPaise, m.igstPaise, m.outputPaise, m.inputPaise, m.netPayablePaise]),
            total(["Total", r.totals.cgstPaise, r.totals.sgstPaise, r.totals.igstPaise, r.totals.outputPaise, r.totals.inputPaise, r.totals.netPayablePaise]),
          ],
          notes,
        };
      }
      if (report === "gst-rates") {
        return {
          filename: `gst_outward_by_rate_${suffix}`,
          title: "Outward Supplies by Rate (GSTR-1 summary)",
          subtitle: period,
          columns: [
            { header: "Supply" },
            { header: "Rate" },
            { header: "Lines", kind: "number" },
            { header: "Taxable value", kind: "money" },
            { header: "CGST", kind: "money" },
            { header: "SGST", kind: "money" },
            { header: "IGST", kind: "money" },
          ],
          rows: [
            ...r.byRate.map((x) => [x.supply === "b2b" ? "B2B" : "B2C", formatBasisPoints(x.rateBps), x.lines, x.taxablePaise, x.cgstPaise, x.sgstPaise, x.igstPaise]),
            total(["Total", null, null, r.totals.taxablePaise, r.byRate.reduce((s, x) => s + x.cgstPaise, 0), r.byRate.reduce((s, x) => s + x.sgstPaise, 0), r.byRate.reduce((s, x) => s + x.igstPaise, 0)]),
          ],
          notes,
        };
      }
      if (report === "gst-b2b") {
        return {
          filename: `gst_b2b_invoices_${suffix}`,
          title: "B2B Invoices",
          subtitle: period,
          columns: [
            { header: "Invoice" },
            { header: "Date", kind: "date" },
            { header: "Customer", width: 2 },
            { header: "GSTIN" },
            { header: "Place of supply" },
            { header: "Taxable", kind: "money" },
            { header: "CGST", kind: "money" },
            { header: "SGST", kind: "money" },
            { header: "IGST", kind: "money" },
            { header: "Total", kind: "money" },
          ],
          rows: r.b2bInvoices.map((x) => [x.invoiceNumber, x.issueDate, x.customer, x.gstin, x.placeOfSupply, x.taxablePaise, x.cgstPaise, x.sgstPaise, x.igstPaise, x.totalPaise]),
          notes,
        };
      }
      return {
        filename: `gst_input_credit_${suffix}`,
        title: "Input Tax Credit Register",
        subtitle: period,
        columns: [
          { header: "Paid on", kind: "date" },
          { header: "Expense" },
          { header: "Vendor", width: 2 },
          { header: "Vendor GSTIN" },
          { header: "Bill no." },
          { header: "Amount", kind: "money" },
          { header: "GST", kind: "money" },
          { header: "Total", kind: "money" },
        ],
        rows: [
          ...r.inputCredits.map((x) => [x.date, x.expenseNumber, x.vendorName, x.vendorGstin, x.billNumber, x.amountPaise, x.gstPaise, x.totalPaise]),
          total(["Total", null, null, null, null, r.inputCredits.reduce((s, x) => s + x.amountPaise, 0), r.inputCredits.reduce((s, x) => s + x.gstPaise, 0), r.inputCredits.reduce((s, x) => s + x.totalPaise, 0)]),
        ],
        notes,
      };
    }
  }
}
