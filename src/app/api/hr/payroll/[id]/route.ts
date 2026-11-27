import { apiRoute, parseBody } from "@/lib/api/handler";
import { NotFoundError } from "@/lib/errors";
import { payslipAdjustSchema } from "@/lib/validations/payroll";
import { deleteDraftPayslip, getPayslip, updatePayslipAdjustments } from "@/services/hr/payroll.service";

/** Own approved payslips for everyone; any payslip with payroll:read (checked in the service). */
export const GET = apiRoute({}, async ({ user, params }) => {
  const payslip = await getPayslip(user, params.id);
  if (!payslip) throw new NotFoundError("Payslip");
  return payslip;
});

export const PATCH = apiRoute({ permission: "payroll:manage" }, async ({ req, user, params }) =>
  updatePayslipAdjustments(user, params.id, await parseBody(req, payslipAdjustSchema)),
);

export const DELETE = apiRoute({ permission: "payroll:manage" }, async ({ user, params }) => deleteDraftPayslip(user, params.id));
