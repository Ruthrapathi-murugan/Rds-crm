import { apiRoute } from "@/lib/api/handler";
import { NotFoundError } from "@/lib/errors";
import { resolveReportRange } from "@/lib/report-range";
import { formatDate } from "@/lib/utils/date";
import { formatINR } from "@/lib/utils/money";
import { getMoneyAccount, moneyAccountLedger } from "@/services/accounts/banking.service";
import { exportTable, parseExportFormat } from "@/services/export.service";

/** Account statement export: ?from=&to= (or ?range=) and ?format=csv|xlsx|pdf. */
export const GET = apiRoute({ permission: "accounts:read" }, async ({ req, params }) => {
  const sp = Object.fromEntries(req.nextUrl.searchParams);
  const account = await getMoneyAccount(params.id);
  if (!account) throw new NotFoundError("Account");
  const range = resolveReportRange(sp);
  const ledger = await moneyAccountLedger(params.id, range);
  const lines = [...ledger.lines].reverse(); // a statement reads oldest first
  return exportTable(parseExportFormat(sp.format), {
    filename: `${account.name}_statement_${range.fromInput}_to_${range.toInput}`,
    title: `${account.name} statement`,
    subtitle: `${formatDate(range.from)} to ${formatDate(range.to)}`,
    summary: [
      { label: "Opening balance", value: formatINR(ledger.openingPaise) },
      { label: "Money in", value: formatINR(ledger.inPaise) },
      { label: "Money out", value: formatINR(ledger.outPaise) },
      { label: "Closing balance", value: formatINR(ledger.closingPaise) },
    ],
    columns: [
      { header: "Date", kind: "date" },
      { header: "Entry" },
      { header: "Details", width: 3 },
      { header: "Reference" },
      { header: "Money in", kind: "money" },
      { header: "Money out", kind: "money" },
      { header: "Balance", kind: "money" },
      { header: "Reconciled" },
    ],
    rows: [
      { cells: [range.from, "", "Opening balance", "", null, null, ledger.openingPaise, ""], emphasis: "heading" },
      ...lines.map((l) => [
        l.date,
        l.entryNumber,
        l.memo && l.memo !== l.narration ? `${l.narration} (${l.memo})` : l.narration,
        l.sourceLabel,
        l.debitPaise || null,
        l.creditPaise || null,
        l.balancePaise,
        l.reconciled ? "Yes" : "",
      ]),
      { cells: [range.to, "", "Closing balance", "", ledger.inPaise, ledger.outPaise, ledger.closingPaise, ""], emphasis: "total" },
    ],
  });
});
