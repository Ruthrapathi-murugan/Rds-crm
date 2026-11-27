import { apiRoute, parseBody } from "@/lib/api/handler";
import { hrSettingsSchema } from "@/lib/validations/accounts-settings";
import { updateHrSettings } from "@/services/accounts/accounts-settings.service";

export const PUT = apiRoute({ permission: "accounts:settings" }, async ({ req, user }) =>
  updateHrSettings(user, await parseBody(req, hrSettingsSchema)),
);
