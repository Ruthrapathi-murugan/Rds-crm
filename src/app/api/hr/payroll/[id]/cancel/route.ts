import { apiRoute, parseBody } from "@/lib/api/handler";
import { cancelPayslipSchema } from "@/lib/validations/payroll";
import { cancelPayslip } from "@/services/hr/payroll.service";

export const POST = apiRoute({ permission: "payroll:approve" }, async ({ req, user, params }) => {
  const { reason } = await parseBody(req, cancelPayslipSchema);
  return cancelPayslip(user, params.id, reason);
});
