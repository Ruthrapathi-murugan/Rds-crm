import { apiRoute, parseBody } from "@/lib/api/handler";
import { NotFoundError } from "@/lib/errors";
import { fundingUpdateSchema } from "@/lib/validations/funding";
import { getFunding, updateFunding } from "@/services/accounts/funding.service";

export const GET = apiRoute({ permission: "accounts:read" }, async ({ user, params }) => {
  const funding = await getFunding(user, params.id);
  if (!funding) throw new NotFoundError("Funding");
  return funding;
});

export const PUT = apiRoute({ permission: "accounts:write" }, async ({ req, user, params }) =>
  updateFunding(user, params.id, await parseBody(req, fundingUpdateSchema)),
);
