import { z } from "zod";
import { apiRoute, parseBody } from "@/lib/api/handler";
import { setLedgerAccountActive } from "@/services/accounts/journal.service";

export const POST = apiRoute({ permission: "journals:write" }, async ({ req, user, params }) => {
  const { active } = await parseBody(req, z.object({ active: z.boolean() }));
  return setLedgerAccountActive(user, params.id, active);
});
