import { apiRoute, parseBody } from "@/lib/api/handler";
import { cancelRecordSchema } from "@/lib/validations/income";
import { cancelIncome } from "@/services/accounts/income.service";

export const POST = apiRoute({ permission: "accounts:write" }, async ({ req, user, params }) =>
  cancelIncome(user, params.id, (await parseBody(req, cancelRecordSchema)).reason),
);
