import { apiRoute, parseBody } from "@/lib/api/handler";
import { moneyAccountFormSchema } from "@/lib/validations/banking";
import { createMoneyAccount, listMoneyAccounts } from "@/services/accounts/banking.service";

export const GET = apiRoute({ permission: "accounts:read" }, async () => listMoneyAccounts());

export const POST = apiRoute({ permission: "accounts:write" }, async ({ req, user }) =>
  createMoneyAccount(user, await parseBody(req, moneyAccountFormSchema)),
);
