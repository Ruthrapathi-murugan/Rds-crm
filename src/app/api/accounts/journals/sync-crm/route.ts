import { apiRoute } from "@/lib/api/handler";
import { syncCrmPostings } from "@/services/accounts/crm-postings";

/** Posts invoices and payments recorded before the ledger existed. Safe to run repeatedly. */
export const POST = apiRoute({ permission: "journals:write" }, async ({ user }) => syncCrmPostings(user));
