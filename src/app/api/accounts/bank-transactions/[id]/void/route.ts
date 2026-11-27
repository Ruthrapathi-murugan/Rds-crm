import { apiRoute, parseBody } from "@/lib/api/handler";
import { voidReasonSchema } from "@/lib/validations/banking";
import { voidBankTransaction } from "@/services/accounts/banking.service";

export const POST = apiRoute({ permission: "accounts:write" }, async ({ req, user, params }) => {
  const { reason } = await parseBody(req, voidReasonSchema);
  return voidBankTransaction(user, params.id, reason);
});
