import { apiRoute, parseBody } from "@/lib/api/handler";
import { ledgerAccountFormSchema } from "@/lib/validations/journal";
import { createLedgerAccount, listLedgerAccounts } from "@/services/accounts/journal.service";

export const GET = apiRoute({ permission: "accounts:read" }, async () => listLedgerAccounts());

export const POST = apiRoute({ permission: "journals:write" }, async ({ req, user }) =>
  createLedgerAccount(user, await parseBody(req, ledgerAccountFormSchema)),
);
