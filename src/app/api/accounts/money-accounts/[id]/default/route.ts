import { apiRoute } from "@/lib/api/handler";
import { setDefaultMoneyAccountSetting } from "@/services/accounts/accounts-settings.service";

export const POST = apiRoute({ permission: "accounts:write" }, async ({ user, params }) => setDefaultMoneyAccountSetting(user, params.id));
