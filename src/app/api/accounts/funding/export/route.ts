import { apiRoute } from "@/lib/api/handler";
import { fundingFilters, parseDateRange, periodLabel } from "@/components/accounts/list-filters";
import { FUNDING_STATUS_LABELS, FUNDING_TYPE_LABELS } from "@/lib/constants";
import { formatINR } from "@/lib/utils/money";
import { exportTable, parseExportFormat } from "@/services/export.service";
import { fundingForExport } from "@/services/accounts/funding.service";

export const GET = apiRoute({ permission: "accounts:read" }, async ({ req }) => {
  const sp = Object.fromEntries(req.nextUrl.searchParams);
  const rows = await fundingForExport(fundingFilters(sp), sp.q ?? "");
  const live = rows.filter((r) => r.status !== "cancelled");
  const total = live.reduce((t, r) => t + r.amountPaise, 0);
  const outstanding = live.reduce((t, r) => t + r.outstandingPaise, 0);
  return exportTable(parseExportFormat(sp.format), {
    filename: "funding-ledger",
    title: "Funding ledger",
    subtitle: periodLabel(parseDateRange(sp)),
    summary: [
      { label: "Funding received", value: formatINR(total) },
      { label: "Outstanding to repay", value: formatINR(outstanding) },
    ],
    columns: [
      { header: "Funding no." },
      { header: "Date", kind: "date" },
      { header: "Type", width: 1.5 },
      { header: "Investor / lender", width: 2 },
      { header: "Source", width: 1.5 },
      { header: "Nature" },
      { header: "Rate", kind: "percent" },
      { header: "Status" },
      { header: "Amount", kind: "money" },
      { header: "Repaid", kind: "money" },
      { header: "Outstanding", kind: "money" },
    ],
    rows: [
      ...rows.map((r) => [
        r.fundingNumber,
        r.receivedAt,
        FUNDING_TYPE_LABELS[r.type],
        r.investorName,
        r.source,
        r.nature === "capital" ? "Capital (equity)" : "Borrowed (liability)",
        r.interestRateBps || null,
        FUNDING_STATUS_LABELS[r.status],
        r.amountPaise,
        r.repaidPaise,
        r.outstandingPaise,
      ]),
      { cells: ["Total (excl. cancelled)", null, null, null, null, null, null, null, total, live.reduce((t, r) => t + r.repaidPaise, 0), outstanding], emphasis: "total" as const },
    ],
    notes: ["Funding is capital or borrowing — it is never counted as business revenue."],
  });
});
