import { apiRoute, parseBody } from "@/lib/api/handler";
import { fundingFilters } from "@/components/accounts/list-filters";
import { parseListParams } from "@/lib/list-params";
import { fundingFormSchema } from "@/lib/validations/funding";
import { createFunding, FUNDING_SORTS, listFunding } from "@/services/accounts/funding.service";

export const GET = apiRoute({ permission: "accounts:read" }, async ({ req, user }) => {
  const sp = Object.fromEntries(req.nextUrl.searchParams);
  return listFunding(user, parseListParams(sp, { sortable: FUNDING_SORTS, defaultSort: "receivedAt" }), fundingFilters(sp));
});

export const POST = apiRoute({ permission: "accounts:write" }, async ({ req, user }) => createFunding(user, await parseBody(req, fundingFormSchema)));
