import { apiRoute } from "@/lib/api/handler";
import { incomeFilters, parseDateRange, periodLabel } from "@/components/accounts/list-filters";
import { INCOME_CATEGORY_LABELS, INCOME_STATUS_LABELS, PAYMENT_METHOD_LABELS } from "@/lib/constants";
import { formatINR } from "@/lib/utils/money";
import { exportTable, parseExportFormat } from "@/services/export.service";
import { incomeForExport } from "@/services/accounts/income.service";

export const GET = apiRoute({ permission: "accounts:read" }, async ({ req }) => {
  const sp = Object.fromEntries(req.nextUrl.searchParams);
  const rows = await incomeForExport(incomeFilters(sp), sp.q ?? "");
  const received = rows.filter((r) => r.status === "received").reduce((t, r) => t + r.amountPaise, 0);
  const pending = rows.filter((r) => r.status === "pending").reduce((t, r) => t + r.amountPaise, 0);
  return exportTable(parseExportFormat(sp.format), {
    filename: "income-register",
    title: "Income register",
    subtitle: periodLabel(parseDateRange(sp)),
    summary: [
      { label: "Received", value: formatINR(received) },
      { label: "Pending", value: formatINR(pending) },
      { label: "Entries", value: String(rows.length) },
    ],
    columns: [
      { header: "Income no." },
      { header: "Date", kind: "date" },
      { header: "Client", width: 2 },
      { header: "Category", width: 1.5 },
      { header: "Project / service", width: 1.5 },
      { header: "Invoice no." },
      { header: "Method" },
      { header: "Account" },
      { header: "Status" },
      { header: "Amount", kind: "money" },
    ],
    rows: [
      ...rows.map((r) => [
        r.incomeNumber,
        r.date,
        r.clientName,
        INCOME_CATEGORY_LABELS[r.category],
        [r.projectName, r.serviceReference].filter(Boolean).join(" · "),
        r.invoiceNumber,
        PAYMENT_METHOD_LABELS[r.method],
        r.accountName ?? "",
        INCOME_STATUS_LABELS[r.status],
        r.amountPaise,
      ]),
      { cells: ["Total received", null, null, null, null, null, null, null, null, received], emphasis: "total" as const },
    ],
  });
});
