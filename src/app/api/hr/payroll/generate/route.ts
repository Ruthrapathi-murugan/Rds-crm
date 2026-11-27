import { apiRoute, parseBody } from "@/lib/api/handler";
import { generatePayrollSchema } from "@/lib/validations/payroll";
import { generatePayroll } from "@/services/hr/payroll.service";

export const POST = apiRoute({ permission: "payroll:manage" }, async ({ req, user }) => {
  const { month } = await parseBody(req, generatePayrollSchema);
  return generatePayroll(user, month);
});
