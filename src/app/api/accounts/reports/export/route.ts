import { apiRoute } from "@/lib/api/handler";
import { BadRequestError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { isMonthKey, monthKeyOf } from "@/lib/hr/calendar";
import { hasAnyPermission } from "@/lib/permissions";
import { resolveReportRange } from "@/lib/report-range";
import { exportTable, parseExportFormat } from "@/services/export.service";
import { buildReportTable, REPORT_KEYS, REPORT_PERMISSIONS, type ReportKey } from "../report-exports";

/**
 * Accounts report exports.
 *   ?report=<key>&format=csv|xlsx|pdf&from=yyyy-MM-dd&to=yyyy-MM-dd (or &range=<preset>)
 *   ledger: &account=<ledger account id>; attendance: &month=yyyy-MM
 * Each report checks its own permission (financial reports need accounts:read).
 */
export const GET = apiRoute({}, async ({ req, user }) => {
  const sp = Object.fromEntries(req.nextUrl.searchParams);
  const report = sp.report as ReportKey;
  if (!(REPORT_KEYS as readonly string[]).includes(report)) throw new BadRequestError("Unknown report.");
  if (!hasAnyPermission(user, REPORT_PERMISSIONS[report])) throw new ForbiddenError();

  const range = resolveReportRange(sp);
  const table = await buildReportTable(report, {
    from: range.from,
    to: range.to,
    fromKey: range.fromInput,
    toKey: range.toInput,
    account: typeof sp.account === "string" ? sp.account : undefined,
    month: isMonthKey(sp.month) ? sp.month : monthKeyOf(range.to),
  });
  if (!table) throw report === "ledger" ? new BadRequestError("Choose a ledger account.") : new NotFoundError("Report");
  return exportTable(parseExportFormat(sp.format), table);
});
