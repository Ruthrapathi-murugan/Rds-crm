import { apiRoute, parseBody } from "@/lib/api/handler";
import { NotFoundError } from "@/lib/errors";
import { expenseFormSchema } from "@/lib/validations/expense";
import { getExpense, updateExpense } from "@/services/accounts/expense.service";

export const GET = apiRoute({ permission: "accounts:read" }, async ({ user, params }) => {
  const expense = await getExpense(user, params.id);
  if (!expense) throw new NotFoundError("Expense");
  return expense;
});

export const PUT = apiRoute({ permission: "accounts:write" }, async ({ req, user, params }) =>
  updateExpense(user, params.id, await parseBody(req, expenseFormSchema)),
);
