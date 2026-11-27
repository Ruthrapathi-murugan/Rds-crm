import { apiRoute, parseBody } from "@/lib/api/handler";
import { reverseJournalSchema } from "@/lib/validations/journal";
import { reverseManualJournal } from "@/services/accounts/journal.service";

export const POST = apiRoute({ permission: "journals:write" }, async ({ req, user, params }) => {
  const { reason } = await parseBody(req, reverseJournalSchema);
  return reverseManualJournal(user, params.id, reason);
});
