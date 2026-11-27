import { apiRoute, parseBody } from "@/lib/api/handler";
import { advanceRepaymentSchema } from "@/lib/validations/advance";
import { repayAdvance } from "@/services/hr/advance.service";

export const POST = apiRoute({ permission: "payroll:pay" }, async ({ req, user, params }) =>
  repayAdvance(user, params.id, await parseBody(req, advanceRepaymentSchema)),
);
