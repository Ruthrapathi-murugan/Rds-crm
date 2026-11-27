import { apiRoute, parseBody } from "@/lib/api/handler";
import { cancelRecordSchema } from "@/lib/validations/income";
import { cancelLoan } from "@/services/accounts/loan.service";

export const POST = apiRoute({ permission: "accounts:write" }, async ({ req, user, params }) =>
  cancelLoan(user, params.id, (await parseBody(req, cancelRecordSchema)).reason),
);
