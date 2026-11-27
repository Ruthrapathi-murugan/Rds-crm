import { apiRoute, parseBody } from "@/lib/api/handler";
import { salaryPaymentSchema } from "@/lib/validations/payroll";
import { recordSalaryPayment } from "@/services/hr/payroll.service";

export const POST = apiRoute({ permission: "payroll:pay" }, async ({ req, user, params }) =>
  recordSalaryPayment(user, params.id, await parseBody(req, salaryPaymentSchema)),
);
