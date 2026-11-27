import { apiRoute, parseBody } from "@/lib/api/handler";
import { cancelRecordSchema } from "@/lib/validations/income";
import { cancelFunding } from "@/services/accounts/funding.service";

export const POST = apiRoute({ permission: "accounts:write" }, async ({ req, user, params }) =>
  cancelFunding(user, params.id, (await parseBody(req, cancelRecordSchema)).reason),
);
