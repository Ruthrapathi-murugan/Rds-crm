import { apiRoute, parseBody } from "@/lib/api/handler";
import { rejectExpenseSchema } from "@/lib/validations/expense";
import { reviewExpense } from "@/services/accounts/expense.service";

export const POST = apiRoute({ permission: "expenses:approve" }, async ({ req, user, params }) =>
  reviewExpense(user, params.id, "reject", (await parseBody(req, rejectExpenseSchema)).note),
);
