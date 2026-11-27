import { apiRoute, parseBody } from "@/lib/api/handler";
import { ledgerAccountFormSchema } from "@/lib/validations/journal";
import { updateLedgerAccount } from "@/services/accounts/journal.service";

export const PUT = apiRoute({ permission: "journals:write" }, async ({ req, user, params }) =>
  updateLedgerAccount(user, params.id, await parseBody(req, ledgerAccountFormSchema)),
);
