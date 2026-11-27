import { apiRoute } from "@/lib/api/handler";
import { loanFilters } from "@/components/accounts/list-filters";
import { INTEREST_METHOD_LABELS, LOAN_STATUS_LABELS } from "@/lib/constants";
import { formatDate } from "@/lib/utils/date";
import { formatINR } from "@/lib/utils/money";
import { exportTable, parseExportFormat } from "@/services/export.service";
import { loansForExport } from "@/services/accounts/loan.service";

export const GET = apiRoute({ permission: "accounts:read" }, async ({ req }) => {
  const sp = Object.fromEntries(req.nextUrl.searchParams);
  const rows = await loansForExport(loanFilters(sp), sp.q ?? "");
  const outstanding = rows.reduce((t, r) => t + (r.status === "active" ? r.outstandingPaise : 0), 0);
  return exportTable(parseExportFormat(sp.format), {
    filename: "loan-outstanding",
    title: "Loan outstanding report",
    subtitle: `As of ${formatDate(new Date())}`,
    summary: [{ label: "Total outstanding", value: formatINR(outstanding) }],
    columns: [
      { header: "Loan no." },
      { header: "Lender", width: 2 },
      { header: "Start", kind: "date" },
      { header: "Rate", kind: "percent" },
      { header: "Method", width: 1.5 },
      { header: "Tenure (months)", kind: "number" },
      { header: "Status" },
      { header: "Next due", kind: "date" },
      { header: "Principal", kind: "money" },
      { header: "EMI", kind: "money" },
      { header: "Interest paid", kind: "money" },
      { header: "Outstanding", kind: "money" },
    ],
    rows: [
      ...rows.map((r) => [
        r.loanNumber,
        r.lenderName,
        r.startDate,
        r.interestRateBps,
        INTEREST_METHOD_LABELS[r.interestMethod],
        r.tenureMonths,
        LOAN_STATUS_LABELS[r.status],
        r.nextDue?.dueDate ?? null,
        r.principalPaise,
        r.emiPaise,
        r.interestPaidPaise,
        r.outstandingPaise,
      ]),
      { cells: ["Total outstanding", null, null, null, null, null, null, null, null, null, null, outstanding], emphasis: "total" as const },
    ],
  });
});
