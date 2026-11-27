import "server-only";
import { renderToBuffer } from "@react-pdf/renderer";
import { csvResponse, toCsv, type CsvValue } from "@/lib/csv";
import { registerPdfFonts } from "@/lib/pdf/fonts";
import { TableReportPdf } from "@/lib/pdf/table-report-pdf";
import { formatDate, formatDateTime } from "@/lib/utils/date";
import { formatBasisPoints, formatINR, paiseToRupeeString } from "@/lib/utils/money";
import { buildXlsx } from "@/lib/xlsx";
import { getCompanySettings } from "./settings.service";

/**
 * One export path for every report: describe the table once (raw values,
 * money in paise) and get CSV, Excel (.xlsx) or PDF.
 */

export const EXPORT_FORMATS = ["csv", "xlsx", "pdf"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export function parseExportFormat(value: string | null | undefined): ExportFormat {
  return (EXPORT_FORMATS as readonly string[]).includes(value ?? "") ? (value as ExportFormat) : "csv";
}

export type ExportColumn = {
  header: string;
  /** money = integer paise; percent = basis points; date = Date or ISO string. */
  kind?: "text" | "money" | "number" | "date" | "datetime" | "percent";
  /** Relative column width in the PDF (default 1; use 2–3 for names and descriptions). */
  width?: number;
};

export type ExportCell = string | number | Date | null | undefined;
export type ExportRow = ExportCell[] | { cells: ExportCell[]; emphasis?: "heading" | "total" };

export type ExportTable = {
  /** File name without extension. */
  filename: string;
  title: string;
  subtitle?: string;
  columns: ExportColumn[];
  rows: ExportRow[];
  /** Headline figures shown above the PDF table (and as preamble lines elsewhere). */
  summary?: { label: string; value: string }[];
  notes?: string[];
};

const rowCells = (row: ExportRow) => (Array.isArray(row) ? row : row.cells);
const rowEmphasis = (row: ExportRow) => (Array.isArray(row) ? undefined : row.emphasis);

function asDate(value: ExportCell): Date | null {
  if (value instanceof Date) return value;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

/** Display text, as in the PDF. */
function displayValue(value: ExportCell, kind: ExportColumn["kind"]): string {
  if (value === null || value === undefined || value === "") return "";
  if (kind === "money" && typeof value === "number") return formatINR(value);
  if (kind === "percent" && typeof value === "number") return formatBasisPoints(value);
  if (kind === "date" || kind === "datetime") {
    const d = asDate(value);
    if (d) return kind === "date" ? formatDate(d) : formatDateTime(d);
  }
  if (kind === "number" && typeof value === "number") return new Intl.NumberFormat("en-IN").format(value);
  return String(value);
}

/** Plain value for CSV (rupees with two decimals, readable dates). */
function csvValue(value: ExportCell, kind: ExportColumn["kind"]): CsvValue {
  if (value === null || value === undefined) return "";
  if (kind === "money" && typeof value === "number") return paiseToRupeeString(value);
  if (kind === "percent" && typeof value === "number") return (value / 100).toFixed(2);
  if (value instanceof Date || kind === "date" || kind === "datetime") return displayValue(value, kind);
  return typeof value === "number" ? value : String(value);
}

/** Value for Excel: numbers stay numeric (money in rupees). */
function xlsxValue(value: ExportCell, kind: ExportColumn["kind"]): string | number | null {
  if (value === null || value === undefined || value === "") return null;
  if (kind === "money" && typeof value === "number") return Number(paiseToRupeeString(value));
  if (kind === "percent" && typeof value === "number") return value / 100;
  if (typeof value === "number") return value;
  return displayValue(value, kind);
}

const safeName = (name: string) => name.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/_+/g, "_").slice(0, 120);

export async function exportTable(format: ExportFormat, table: ExportTable): Promise<Response> {
  const kinds = table.columns.map((c) => c.kind ?? "text");
  const preamble = [table.title, ...(table.subtitle ? [table.subtitle] : []), ...(table.summary ?? []).map((s) => `${s.label}: ${s.value}`)];

  if (format === "csv") {
    const headers = table.columns.map((c) => (c.kind === "money" ? `${c.header} (INR)` : c.header));
    return csvResponse(
      `${safeName(table.filename)}.csv`,
      toCsv(
        headers,
        table.rows.map((row) => rowCells(row).map((v, i) => csvValue(v, kinds[i]))),
      ),
    );
  }

  if (format === "xlsx") {
    const buffer = buildXlsx([
      {
        name: table.title,
        preamble,
        columns: table.columns.map((c) => ({
          header: c.kind === "money" ? `${c.header} (₹)` : c.header,
          money: c.kind === "money",
          width: c.width && c.width > 1 ? 12 + c.width * 8 : undefined,
        })),
        rows: table.rows.map((row) => ({
          cells: rowCells(row).map((v, i) => xlsxValue(v, kinds[i])),
          bold: Boolean(rowEmphasis(row)),
        })),
      },
    ]);
    return new Response(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${safeName(table.filename)}.xlsx"`,
        "Cache-Control": "private, no-store",
      },
    });
  }

  const settings = await getCompanySettings();
  registerPdfFonts();
  const buffer = await renderToBuffer(
    <TableReportPdf
      companyName={settings.companyName}
      title={table.title}
      subtitle={table.subtitle}
      generatedAt={formatDateTime(new Date())}
      columns={table.columns.map((c) => ({
        header: c.header,
        align: c.kind && c.kind !== "text" && c.kind !== "date" && c.kind !== "datetime" ? "right" : "left",
        width: c.width ?? 1,
      }))}
      rows={table.rows.map((row) => ({
        cells: rowCells(row).map((v, i) => displayValue(v, kinds[i])),
        emphasis: rowEmphasis(row),
      }))}
      summary={table.summary}
      notes={table.notes}
    />,
  );
  return new Response(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${safeName(table.filename)}.pdf"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
