import { apiRoute } from "@/lib/api/handler";
import { isMonthKey, monthBounds, monthKeyOf, formatMonthKey } from "@/lib/hr/calendar";
import { exportTable, parseExportFormat } from "@/services/export.service";
import { expenseCategoryReport } from "@/services/accounts/expense.service";

export const GET = apiRoute({ permission: "accounts:read" }, async ({ req }) => {
  const sp = Object.fromEntries(req.nextUrl.searchParams);
  const month = isMonthKey(sp.month) ? sp.month : monthKeyOf(new Date());
  const { start, end } = monthBounds(month);
  const rows = (await expenseCategoryReport({ from: start, to: end })).filter((r) => r.count > 0);
  const total = (k: "amountPaise" | "gstPaise" | "totalPaise" | "paidPaise" | "unpaidPaise") => rows.reduce((t, r) => t + r[k], 0);
  return exportTable(parseExportFormat(sp.format), {
    filename: `expense-report-${month}`,
    title: "Monthly expense report",
    subtitle: formatMonthKey(month),
    columns: [
      { header: "Category", width: 2 },
      { header: "Bills", kind: "number" },
      { header: "Amount", kind: "money" },
      { header: "GST", kind: "money" },
      { header: "Total", kind: "money" },
      { header: "Paid", kind: "money" },
      { header: "Unpaid", kind: "money" },
    ],
    rows: [
      ...rows.map((r) => [r.label, r.count, r.amountPaise, r.gstPaise, r.totalPaise, r.paidPaise, r.unpaidPaise]),
      { cells: ["Total", rows.reduce((t, r) => t + r.count, 0), total("amountPaise"), total("gstPaise"), total("totalPaise"), total("paidPaise"), total("unpaidPaise")], emphasis: "total" as const },
    ],
    notes: ["By expense date. Rejected and cancelled expenses are excluded."],
  });
});
