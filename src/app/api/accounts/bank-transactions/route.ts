import { apiRoute, parseBody } from "@/lib/api/handler";
import { bankTransactionFormSchema } from "@/lib/validations/banking";
import { createBankTransaction } from "@/services/accounts/banking.service";

export const POST = apiRoute({ permission: "accounts:write" }, async ({ req, user }) =>
  createBankTransaction(user, await parseBody(req, bankTransactionFormSchema)),
);
