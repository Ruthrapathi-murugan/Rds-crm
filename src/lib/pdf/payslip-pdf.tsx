import "server-only";
import { Document, Image, Page, Text, View } from "@react-pdf/renderer";
import { amountInWords } from "@/lib/utils/amount-words";
import { formatDate, formatDateTime } from "@/lib/utils/date";
import { formatINR } from "@/lib/utils/money";
import { ContactFooter } from "./contact-footer";
import type { PdfSeller } from "./document-pdf";
import { PDF_COLORS, pdfStyles as s } from "./styles";

export type PayslipPdfProps = {
  seller: PdfSeller;
  payslipNumber: string;
  monthLabel: string;
  employee: {
    code: string;
    name: string;
    designation: string;
    department: string;
    joiningDate: string | null;
    pan: string;
    bankName: string;
    accountNumberMasked: string;
    ifsc: string;
  };
  attendance: {
    workingDays: number;
    payableDays: number;
    presentDays: number;
    paidLeaveDays: number;
    unpaidLeaveDays: number;
    absentDays: number;
    halfDays: number;
    overtimeMinutes: number;
  };
  earnings: { label: string; amountPaise: number }[];
  deductions: { label: string; amountPaise: number }[];
  /** Sum of the earnings rows (before loss-of-pay deductions). */
  totalEarningsPaise: number;
  totalDeductionsPaise: number;
  netPaise: number;
  paidPaise: number;
  paymentStatusLabel: string;
  payments: { paidAt: string; amountPaise: number; methodLabel: string; reference: string }[];
  generatedAt: string;
};

function AmountTable({ title, rows, totalLabel, totalPaise }: { title: string; rows: { label: string; amountPaise: number }[]; totalLabel: string; totalPaise: number }) {
  return (
    <View style={[s.box, { flex: 1, padding: 0 }]}>
      <View style={[s.between, { backgroundColor: PDF_COLORS.stripe, paddingHorizontal: 10, paddingVertical: 6 }]}>
        <Text style={[s.bold, { fontSize: 9 }]}>{title}</Text>
        <Text style={[s.bold, { fontSize: 9 }]}>Amount</Text>
      </View>
      {rows.length === 0 ? (
        <Text style={[s.muted, { paddingHorizontal: 10, paddingVertical: 6 }]}>None</Text>
      ) : (
        rows.map((row) => (
          <View key={row.label} style={[s.between, { paddingHorizontal: 10, paddingVertical: 4, borderBottomWidth: 0.5, borderBottomColor: PDF_COLORS.border }]}>
            <Text>{row.label}</Text>
            <Text>{formatINR(row.amountPaise)}</Text>
          </View>
        ))
      )}
      <View style={[s.between, { paddingHorizontal: 10, paddingVertical: 6, borderTopWidth: 1, borderTopColor: PDF_COLORS.border }]}>
        <Text style={s.bold}>{totalLabel}</Text>
        <Text style={s.bold}>{formatINR(totalPaise)}</Text>
      </View>
    </View>
  );
}

/** Monthly salary slip (A4 portrait). */
export function PayslipPdf(props: PayslipPdfProps) {
  const e = props.employee;
  const a = props.attendance;
  const details: [string, string][] = [
    ["Employee code", e.code],
    ["Name", e.name],
    ["Designation", e.designation],
    ["Department", e.department],
    ["Date of joining", e.joiningDate ? formatDate(e.joiningDate) : "—"],
    ["PAN", e.pan || "—"],
    ["Bank", e.bankName || "—"],
    ["Account / IFSC", [e.accountNumberMasked, e.ifsc].filter(Boolean).join(" · ") || "—"],
  ];
  const attendance: [string, string][] = [
    ["Working days", String(a.workingDays)],
    ["Payable days", String(a.payableDays)],
    ["Present", String(a.presentDays)],
    ["Paid leave", String(a.paidLeaveDays)],
    ["Unpaid leave", String(a.unpaidLeaveDays)],
    ["Absent", String(a.absentDays)],
    ["Half days", String(a.halfDays)],
    ["Overtime", `${(a.overtimeMinutes / 60).toFixed(1)} h`],
  ];

  return (
    <Document title={`Payslip ${props.monthLabel} — ${e.name}`} author={props.seller.name} creator="RDS CRM">
      <Page size="A4" style={[s.page, { paddingBottom: 72 }]}>
        <View style={[s.between, { alignItems: "flex-start", marginBottom: 12 }]}>
          <View style={[s.row, { alignItems: "center", gap: 10, width: "50%" }]}>
            {props.seller.logo ? (
              // eslint-disable-next-line jsx-a11y/alt-text -- react-pdf's Image has no alt prop
              <Image src={props.seller.logo} style={s.logo} />
            ) : null}
            <View>
              <Text style={[s.docTitle, { fontSize: 20 }]}>PAYSLIP</Text>
              <Text style={s.docNumber}>
                {props.monthLabel} · {props.payslipNumber}
              </Text>
            </View>
          </View>
          <View style={{ width: "48%", alignItems: "flex-end" }}>
            <Text style={[s.sellerName, { fontSize: 14 }]}>{props.seller.name}</Text>
            {[props.seller.address, props.seller.phone ? `Ph: ${props.seller.phone}` : "", props.seller.email]
              .filter(Boolean)
              .map((line) => (
                <Text key={line} style={[s.sellerLine, { fontSize: 8.5 }]}>
                  {line}
                </Text>
              ))}
          </View>
        </View>

        <View style={[s.row, { gap: 12, marginBottom: 12 }]}>
          <View style={[s.box, { flex: 3 }]}>
            <Text style={s.label}>Employee details</Text>
            <View style={[s.row, { flexWrap: "wrap" }]}>
              {details.map(([label, value]) => (
                <View key={label} style={{ width: "50%", paddingVertical: 2 }}>
                  <Text style={[s.muted, s.small]}>{label}</Text>
                  <Text style={s.semibold}>{value}</Text>
                </View>
              ))}
            </View>
          </View>
          <View style={[s.box, { flex: 2 }]}>
            <Text style={s.label}>Attendance</Text>
            {attendance.map(([label, value]) => (
              <View key={label} style={s.totalsRow}>
                <Text style={s.muted}>{label}</Text>
                <Text style={s.semibold}>{value}</Text>
              </View>
            ))}
          </View>
        </View>

        <View style={[s.row, { gap: 12 }]}>
          <AmountTable title="Earnings" rows={props.earnings} totalLabel="Total earnings" totalPaise={props.totalEarningsPaise} />
          <AmountTable title="Deductions" rows={props.deductions} totalLabel="Total deductions" totalPaise={props.totalDeductionsPaise} />
        </View>

        <View style={[s.box, { marginTop: 12, backgroundColor: PDF_COLORS.brandSoft, borderColor: PDF_COLORS.brandSoft }]} wrap={false}>
          <View style={s.between}>
            <View>
              <Text style={s.label}>Net salary</Text>
              <Text style={{ fontSize: 20, fontWeight: 700, color: PDF_COLORS.brand, lineHeight: 1.6 }}>{formatINR(props.netPaise)}</Text>
              <Text style={s.small}>{amountInWords(props.netPaise)}</Text>
            </View>
            <View style={{ alignItems: "flex-end" }}>
              <Text style={s.label}>Payment status</Text>
              <Text style={s.bold}>{props.paymentStatusLabel}</Text>
              <Text style={[s.muted, s.small]}>Paid {formatINR(props.paidPaise)}</Text>
            </View>
          </View>
        </View>

        {props.payments.length > 0 && (
          <View style={{ marginTop: 12 }} wrap={false}>
            <Text style={s.label}>Payments</Text>
            {props.payments.map((p, i) => (
              <View key={i} style={s.totalsRow}>
                <Text style={s.muted}>
                  {formatDate(p.paidAt)} · {p.methodLabel}
                  {p.reference ? ` · Ref ${p.reference}` : ""}
                </Text>
                <Text style={s.semibold}>{formatINR(p.amountPaise)}</Text>
              </View>
            ))}
          </View>
        )}

        <ContactFooter
          location={props.seller.location}
          email={props.seller.email}
          website={props.seller.website}
          meta={
            <>
              <Text>Computer-generated payslip; no signature required.</Text>
              <Text>Generated {formatDateTime(props.generatedAt)}</Text>
            </>
          }
        />
      </Page>
    </Document>
  );
}
