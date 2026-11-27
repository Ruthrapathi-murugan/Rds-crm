import { apiRoute } from "@/lib/api/handler";
import { pdfResponse } from "@/services/pdf.service";
import { payslipPdf } from "@/services/hr/payslip-pdf.service";

/** Payslip PDF. Staff may download only their own approved payslips (checked in the service). */
export const GET = apiRoute({}, async ({ req, user, params }) =>
  pdfResponse(await payslipPdf(user, params.id), req.nextUrl.searchParams.get("inline") === "1"),
);
