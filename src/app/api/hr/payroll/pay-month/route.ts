import { apiRoute, parseBody } from "@/lib/api/handler";
import { payMonthSchema } from "@/lib/validations/payroll";
import { payPayrollMonth } from "@/services/hr/payroll.service";

export const POST = apiRoute({ permission: "payroll:pay" }, async ({ req, user }) => payPayrollMonth(user, await parseBody(req, payMonthSchema)));
