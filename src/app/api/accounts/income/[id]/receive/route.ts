import { apiRoute, parseBody } from "@/lib/api/handler";
import { markIncomeReceivedSchema } from "@/lib/validations/income";
import { markIncomeReceived } from "@/services/accounts/income.service";

export const POST = apiRoute({ permission: "accounts:write" }, async ({ req, user, params }) =>
  markIncomeReceived(user, params.id, await parseBody(req, markIncomeReceivedSchema)),
);
