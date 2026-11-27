import { apiRoute, parseBody } from "@/lib/api/handler";
import { manualJournalSchema } from "@/lib/validations/journal";
import { createManualJournal } from "@/services/accounts/journal.service";

export const POST = apiRoute({ permission: "journals:write" }, async ({ req, user }) =>
  createManualJournal(user, await parseBody(req, manualJournalSchema)),
);
