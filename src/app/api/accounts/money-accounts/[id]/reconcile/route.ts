import { apiRoute, parseBody } from "@/lib/api/handler";
import { reconcileSchema } from "@/lib/validations/banking";
import { finishReconciliation } from "@/services/accounts/banking.service";

export const POST = apiRoute({ permission: "journals:write" }, async ({ req, user, params }) =>
  finishReconciliation(user, params.id, await parseBody(req, reconcileSchema)),
);
