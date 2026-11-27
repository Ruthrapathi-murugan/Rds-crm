import { apiRoute, parseBody } from "@/lib/api/handler";
import { loanFilters } from "@/components/accounts/list-filters";
import { parseListParams } from "@/lib/list-params";
import { loanFormSchema } from "@/lib/validations/loan";
import { createLoan, listLoans, LOAN_SORTS } from "@/services/accounts/loan.service";

export const GET = apiRoute({ permission: "accounts:read" }, async ({ req, user }) => {
  const sp = Object.fromEntries(req.nextUrl.searchParams);
  return listLoans(user, parseListParams(sp, { sortable: LOAN_SORTS, defaultSort: "startDate" }), loanFilters(sp));
});

export const POST = apiRoute({ permission: "accounts:write" }, async ({ req, user }) => createLoan(user, await parseBody(req, loanFormSchema)));
