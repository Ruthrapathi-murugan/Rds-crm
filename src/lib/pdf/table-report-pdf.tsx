import "server-only";
import { Document, Page, Text, View } from "@react-pdf/renderer";
import { PDF_COLORS, pdfStyles as s } from "./styles";

export type PdfReportColumn = { header: string; align?: "left" | "right"; width?: number };
export type PdfReportRow = { cells: string[]; emphasis?: "heading" | "total" };

/**
 * Generic tabular report (financial statements, registers, payroll
 * summaries). Header repeats on every page; landscape for wide tables.
 */
export function TableReportPdf({
  companyName,
  title,
  subtitle,
  generatedAt,
  columns,
  rows,
  summary = [],
  notes = [],
}: {
  companyName: string;
  title: string;
  subtitle?: string;
  generatedAt: string;
  columns: PdfReportColumn[];
  rows: PdfReportRow[];
  summary?: { label: string; value: string }[];
  notes?: string[];
}) {
  const landscape = columns.length > 5;
  const totalWidth = columns.reduce((t, c) => t + (c.width ?? 1), 0);
  const widthOf = (c: PdfReportColumn) => `${((c.width ?? 1) / totalWidth) * 100}%`;

  return (
    <Document title={`${title} — ${companyName}`} author={companyName} creator="RDS CRM">
      <Page size="A4" orientation={landscape ? "landscape" : "portrait"} style={[s.page, { paddingBottom: 40 }]}>
        <View fixed style={{ marginBottom: 12 }}>
          <View style={s.between}>
            <View>
              <Text style={{ fontSize: 15, fontWeight: 700 }}>{title}</Text>
              {subtitle ? <Text style={{ color: PDF_COLORS.slate, marginTop: 2 }}>{subtitle}</Text> : null}
            </View>
            <View style={{ alignItems: "flex-end" }}>
              <Text style={{ fontSize: 11, fontWeight: 700 }}>{companyName}</Text>
              <Text style={[s.muted, s.small]}>Generated {generatedAt}</Text>
            </View>
          </View>
          <View style={[s.rule, { marginTop: 8, marginBottom: 0 }]} />
        </View>

        {summary.length > 0 && (
          <View style={[s.row, { flexWrap: "wrap", gap: 8, marginBottom: 12 }]}>
            {summary.map((item) => (
              <View key={item.label} style={[s.box, { minWidth: 120, paddingVertical: 6 }]}>
                <Text style={s.label}>{item.label}</Text>
                <Text style={{ fontSize: 11, fontWeight: 700 }}>{item.value}</Text>
              </View>
            ))}
          </View>
        )}

        <View style={[s.itemsHeader, { backgroundColor: PDF_COLORS.stripe }]} fixed>
          {columns.map((c, i) => (
            <Text key={i} style={{ width: widthOf(c), paddingHorizontal: 4, textAlign: c.align ?? "left", textTransform: "uppercase" }}>
              {c.header}
            </Text>
          ))}
        </View>
        {rows.length === 0 ? (
          <Text style={[s.muted, { paddingVertical: 12, textAlign: "center" }]}>No records for this period.</Text>
        ) : (
          rows.map((row, r) => (
            <View
              key={r}
              wrap={false}
              style={[
                s.row,
                { paddingVertical: 4, borderBottomWidth: 0.5, borderBottomColor: PDF_COLORS.border, fontSize: 8.5 },
                row.emphasis === "heading" ? { backgroundColor: PDF_COLORS.brandSoft, fontWeight: 700 } : {},
                row.emphasis === "total" ? { fontWeight: 700, borderTopWidth: 1, borderTopColor: PDF_COLORS.text } : {},
              ]}
            >
              {columns.map((c, i) => (
                <Text key={i} style={{ width: widthOf(c), paddingHorizontal: 4, textAlign: c.align ?? "left" }}>
                  {row.cells[i] ?? ""}
                </Text>
              ))}
            </View>
          ))
        )}

        {notes.length > 0 && (
          <View style={{ marginTop: 12 }}>
            {notes.map((note) => (
              <Text key={note} style={[s.muted, s.small]}>
                {note}
              </Text>
            ))}
          </View>
        )}

        <Text
          fixed
          style={[s.muted, { position: "absolute", bottom: 18, left: 36, right: 36, fontSize: 7, textAlign: "right" }]}
          render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`}
        />
      </Page>
    </Document>
  );
}
