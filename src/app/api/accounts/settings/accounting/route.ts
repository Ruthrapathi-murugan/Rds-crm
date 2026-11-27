import { apiRoute, parseBody } from "@/lib/api/handler";
import { accountingSettingsSchema } from "@/lib/validations/accounts-settings";
import { updateAccountingSettings } from "@/services/accounts/accounts-settings.service";

export const PUT = apiRoute({ permission: "accounts:settings" }, async ({ req, user }) =>
  updateAccountingSettings(user, await parseBody(req, accountingSettingsSchema)),
);
