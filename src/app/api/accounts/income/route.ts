import { apiRoute, parseBody } from "@/lib/api/handler";
import { incomeFilters } from "@/components/accounts/list-filters";
import { parseListParams } from "@/lib/list-params";
import { incomeFormSchema } from "@/lib/validations/income";
import { createIncome, INCOME_SORTS, listIncome } from "@/services/accounts/income.service";

export const GET = apiRoute({ permission: "accounts:read" }, async ({ req, user }) => {
  const sp = Object.fromEntries(req.nextUrl.searchParams);
  return listIncome(user, parseListParams(sp, { sortable: INCOME_SORTS, defaultSort: "date" }), incomeFilters(sp));
});

export const POST = apiRoute({ permission: "accounts:write" }, async ({ req, user }) => createIncome(user, await parseBody(req, incomeFormSchema)));
