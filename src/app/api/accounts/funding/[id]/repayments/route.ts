import { apiRoute, parseBody } from "@/lib/api/handler";
import { fundingRepaymentSchema } from "@/lib/validations/funding";
import { addFundingRepayment } from "@/services/accounts/funding.service";

export const POST = apiRoute({ permission: "accounts:write" }, async ({ req, user, params }) =>
  addFundingRepayment(user, params.id, await parseBody(req, fundingRepaymentSchema)),
);
