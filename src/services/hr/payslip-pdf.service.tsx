import "server-only";
import { renderToBuffer } from "@react-pdf/renderer";
import { SALARY_PAYMENT_STATUS_LABELS } from "@/lib/constants";
import { NotFoundError } from "@/lib/errors";
import { formatMonthKey } from "@/lib/hr/calendar";
import { registerPdfFonts } from "@/lib/pdf/fonts";
import { getPdfLogo } from "@/lib/pdf/logo";
import { PayslipPdf } from "@/lib/pdf/payslip-pdf";
import type { SessionUser } from "@/types";
import type { PdfFile } from "../pdf.service";
import { formatSellerAddress, getCompanySettings } from "../settings.service";
import { payslipLines } from "@/components/payroll/payslip-lines";
import { getPayslip } from "./payroll.service";

const fileSafe = (text: string) => text.replace(/[^A-Za-z0-9-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");

/** Renders a payslip. Drafts and cancelled payslips are not issued as PDFs. */
export async function payslipPdf(user: SessionUser, id: string): Promise<PdfFile> {
  const payslip = await getPayslip(user, id);
  if (!payslip || payslip.status !== "approved") throw new NotFoundError("Payslip");
  const settings = await getCompanySettings();
  registerPdfFonts();
  const { earnings, deductions, totalEarningsPaise } = payslipLines(payslip);
  const location = [settings.city, [settings.state, settings.pincode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const buffer = await renderToBuffer(
    <PayslipPdf
      seller={{
        name: settings.companyName,
        address: formatSellerAddress(settings),
        stateName: settings.state,
        stateCode: settings.stateCode,
        gstin: settings.gstin,
        email: settings.email,
        phone: settings.phone,
        website: settings.website,
        location,
        logo: getPdfLogo(),
      }}
      payslipNumber={payslip.payslipNumber}
      monthLabel={formatMonthKey(payslip.month)}
      employee={{
        code: payslip.employeeCode,
        name: payslip.employeeName,
        designation: payslip.designation,
        department: payslip.department,
        joiningDate: payslip.employee.joiningDate,
        pan: payslip.employee.pan,
        bankName: payslip.employee.bankName,
        accountNumberMasked: payslip.employee.accountNumberMasked,
        ifsc: payslip.employee.ifsc,
      }}
      attendance={payslip.attendance}
      earnings={earnings}
      deductions={deductions}
      totalEarningsPaise={totalEarningsPaise}
      totalDeductionsPaise={payslip.totalDeductionsPaise}
      netPaise={payslip.netPaise}
      paidPaise={payslip.paidPaise}
      paymentStatusLabel={SALARY_PAYMENT_STATUS_LABELS[payslip.paymentStatus]}
      payments={payslip.payments.map((p) => ({ paidAt: p.paidAt, amountPaise: p.amountPaise, methodLabel: p.methodLabel, reference: p.reference }))}
      generatedAt={new Date().toISOString()}
    />,
  );
  return { buffer, filename: `Payslip-${payslip.month}-${fileSafe(payslip.employeeCode || payslip.employeeName)}.pdf` };
}
