import { apiRoute, parseBody } from "@/lib/api/handler";
import { generatePayrollSchema } from "@/lib/validations/payroll";
import { approvePayrollMonth } from "@/services/hr/payroll.service";

export const POST = apiRoute({ permission: "payroll:approve" }, async ({ req, user }) => {
  const { month } = await parseBody(req, generatePayrollSchema);
  return approvePayrollMonth(user, month);
});
