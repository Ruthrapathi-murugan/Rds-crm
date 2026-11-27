import { z } from "zod";
import { apiRoute, parseBody } from "@/lib/api/handler";
import { setMoneyAccountActive } from "@/services/accounts/banking.service";

export const POST = apiRoute({ permission: "accounts:write" }, async ({ req, user, params }) => {
  const { active } = await parseBody(req, z.object({ active: z.boolean() }));
  return setMoneyAccountActive(user, params.id, active);
});
