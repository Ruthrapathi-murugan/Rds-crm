import { apiRoute, parseBody } from "@/lib/api/handler";
import { cancelRecordSchema } from "@/lib/validations/income";
import { cancelExpense } from "@/services/accounts/expense.service";

export const POST = apiRoute({ permission: "accounts:write" }, async ({ req, user, params }) =>
  cancelExpense(user, params.id, (await parseBody(req, cancelRecordSchema)).reason),
);
