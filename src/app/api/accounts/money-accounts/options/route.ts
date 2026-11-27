import { apiRoute } from "@/lib/api/handler";
import { ForbiddenError } from "@/lib/errors";
import { hasAnyPermission, hasPermission } from "@/lib/permissions";
import { moneyAccountOptions } from "@/services/accounts/money-accounts";

/**
 * Bank/cash accounts for "received into / paid from" pickers. Open to anyone
 * who records money; balances are shown only to users who may see company
 * financials (accounts:read).
 */
export const GET = apiRoute({}, async ({ user }) => {
  if (!hasAnyPermission(user, ["payments:write", "accounts:read", "accounts:write", "payroll:pay"])) throw new ForbiddenError();
  const options = await moneyAccountOptions();
  if (hasPermission(user, "accounts:read")) return options;
  return options.map(({ value, label, description }) => ({
    value,
    label,
    description: description?.split(" · Balance ")[0],
  }));
});
