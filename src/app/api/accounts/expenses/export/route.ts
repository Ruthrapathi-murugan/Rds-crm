import { apiRoute } from "@/lib/api/handler";
import { expenseFilters, parseDateRange, periodLabel } from "@/components/accounts/list-filters";
import { EXPENSE_CATEGORY_LABELS, EXPENSE_STATUS_LABELS, PAYMENT_METHOD_LABELS } from "@/lib/constants";
import { formatINR } from "@/lib/utils/money";
import { exportTable, parseExportFormat } from "@/services/export.service";
import { expensesForExport } from "@/services/accounts/expense.service";

export const GET = apiRoute({ permission: "accounts:read" }, async ({ req }) => {
  const sp = Object.fromEntries(req.nextUrl.searchParams);
  const rows = (await expensesForExport(expenseFilters(sp), sp.q ?? "")).filter((r) => r.status !== "cancelled" || sp.status === "cancelled");
  const sum = (k: "amountPaise" | "gstPaise" | "totalPaise") => rows.filter((r) => r.status !== "cancelled" && r.status !== "rejected").reduce((t, r) => t + r[k], 0);
  return exportTable(parseExportFormat(sp.format), {
    filename: "expense-register",
    title: "Expense register",
    subtitle: periodLabel(parseDateRange(sp)),
    summary: [
      { label: "Total (incl. GST)", value: formatINR(sum("totalPaise")) },
      { label: "GST input", value: formatINR(sum("gstPaise")) },
      { label: "Entries", value: String(rows.length) },
    ],
    columns: [
      { header: "Expense no." },
      { header: "Date", kind: "date" },
      { header: "Category", width: 1.5 },
      { header: "Description", width: 2.5 },
      { header: "Vendor", width: 1.5 },
      { header: "Bill no." },
      { header: "Status" },
      { header: "Paid via" },
      { header: "Amount", kind: "money" },
      { header: "GST", kind: "money" },
      { header: "Total", kind: "money" },
    ],
    rows: [
      ...rows.map((r) => [
        r.expenseNumber,
        r.expenseDate,
        EXPENSE_CATEGORY_LABELS[r.category],
        r.description,
        r.vendorName,
        r.billNumber,
        EXPENSE_STATUS_LABELS[r.status],
        r.method ? `${PAYMENT_METHOD_LABELS[r.method]}${r.accountName ? ` · ${r.accountName}` : ""}` : "",
        r.amountPaise,
        r.gstPaise,
        r.totalPaise,
      ]),
      { cells: ["Total (excl. rejected/cancelled)", null, null, null, null, null, null, null, sum("amountPaise"), sum("gstPaise"), sum("totalPaise")], emphasis: "total" as const },
    ],
  });
});
