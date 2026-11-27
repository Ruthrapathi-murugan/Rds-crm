import { apiRoute, parseBody } from "@/lib/api/handler";
import { payExpenseSchema } from "@/lib/validations/expense";
import { payExpense } from "@/services/accounts/expense.service";

export const POST = apiRoute({ permission: "accounts:write" }, async ({ req, user, params }) =>
  payExpense(user, params.id, await parseBody(req, payExpenseSchema)),
);
