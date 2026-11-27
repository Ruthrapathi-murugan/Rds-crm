import { apiRoute, parseBody } from "@/lib/api/handler";
import { loanRepaymentSchema } from "@/lib/validations/loan";
import { recordLoanRepayment } from "@/services/accounts/loan.service";

export const POST = apiRoute({ permission: "accounts:write" }, async ({ req, user, params }) =>
  recordLoanRepayment(user, params.id, await parseBody(req, loanRepaymentSchema)),
);
