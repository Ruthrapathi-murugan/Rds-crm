import { apiRoute, parseBody } from "@/lib/api/handler";
import { advanceDisburseSchema } from "@/lib/validations/advance";
import { disburseAdvance } from "@/services/hr/advance.service";

export const POST = apiRoute({ permission: "payroll:pay" }, async ({ req, user, params }) =>
  disburseAdvance(user, params.id, await parseBody(req, advanceDisburseSchema)),
);
