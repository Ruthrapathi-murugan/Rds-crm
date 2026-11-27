import { apiRoute, parseBody } from "@/lib/api/handler";
import { expenseFilters } from "@/components/accounts/list-filters";
import { parseListParams } from "@/lib/list-params";
import { expenseFormSchema } from "@/lib/validations/expense";
import { createExpense, EXPENSE_SORTS, listExpenses } from "@/services/accounts/expense.service";

export const GET = apiRoute({ permission: "accounts:read" }, async ({ req, user }) => {
  const sp = Object.fromEntries(req.nextUrl.searchParams);
  return listExpenses(user, parseListParams(sp, { sortable: EXPENSE_SORTS, defaultSort: "expenseDate" }), expenseFilters(sp));
});

export const POST = apiRoute({ permission: "accounts:write" }, async ({ req, user }) => createExpense(user, await parseBody(req, expenseFormSchema)));
