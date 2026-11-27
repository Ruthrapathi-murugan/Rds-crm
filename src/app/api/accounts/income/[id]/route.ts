import { apiRoute, parseBody } from "@/lib/api/handler";
import { NotFoundError } from "@/lib/errors";
import { incomeFormSchema } from "@/lib/validations/income";
import { getIncome, updateIncome } from "@/services/accounts/income.service";

export const GET = apiRoute({ permission: "accounts:read" }, async ({ user, params }) => {
  const income = await getIncome(user, params.id);
  if (!income) throw new NotFoundError("Income");
  return income;
});

export const PUT = apiRoute({ permission: "accounts:write" }, async ({ req, user, params }) =>
  updateIncome(user, params.id, await parseBody(req, incomeFormSchema)),
);
