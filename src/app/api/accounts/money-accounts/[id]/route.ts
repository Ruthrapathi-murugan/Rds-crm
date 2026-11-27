import { apiRoute, parseBody } from "@/lib/api/handler";
import { NotFoundError } from "@/lib/errors";
import { moneyAccountFormSchema } from "@/lib/validations/banking";
import { getMoneyAccount, updateMoneyAccount } from "@/services/accounts/banking.service";

export const GET = apiRoute({ permission: "accounts:read" }, async ({ params }) => {
  const account = await getMoneyAccount(params.id);
  if (!account) throw new NotFoundError("Account");
  return account;
});

export const PUT = apiRoute({ permission: "accounts:write" }, async ({ req, user, params }) =>
  updateMoneyAccount(user, params.id, await parseBody(req, moneyAccountFormSchema)),
);
