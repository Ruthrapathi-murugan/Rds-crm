import { apiRoute, parseBody } from "@/lib/api/handler";
import { reviewExpenseSchema } from "@/lib/validations/expense";
import { reviewExpense } from "@/services/accounts/expense.service";

export const POST = apiRoute({ permission: "expenses:approve" }, async ({ req, user, params }) =>
  reviewExpense(user, params.id, "approve", (await parseBody(req, reviewExpenseSchema)).note),
);
