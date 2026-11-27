import { apiRoute } from "@/lib/api/handler";
import { ForbiddenError } from "@/lib/errors";
import { hasAnyPermission } from "@/lib/permissions";
import { ledgerAccountOptions } from "@/services/accounts/journal.service";

/**
 * Ledger accounts for pickers. `?for=deposit|withdrawal` limits the list to
 * valid counter accounts for bank transactions; otherwise every active account.
 */
export const GET = apiRoute({}, async ({ req, user }) => {
  if (!hasAnyPermission(user, ["accounts:read", "journals:write"])) throw new ForbiddenError();
  const purpose = req.nextUrl.searchParams.get("for");
  if (purpose === "deposit") return ledgerAccountOptions({ types: ["equity", "income", "liability"], excludeMoney: true });
  if (purpose === "withdrawal") return ledgerAccountOptions({ types: ["expense", "equity", "liability"], excludeMoney: true });
  return ledgerAccountOptions();
});
