import { apiRoute, parseBody } from "@/lib/api/handler";
import { NotFoundError } from "@/lib/errors";
import { loanUpdateSchema } from "@/lib/validations/loan";
import { getLoan, updateLoan } from "@/services/accounts/loan.service";

export const GET = apiRoute({ permission: "accounts:read" }, async ({ user, params }) => {
  const loan = await getLoan(user, params.id);
  if (!loan) throw new NotFoundError("Loan");
  return loan;
});

export const PUT = apiRoute({ permission: "accounts:write" }, async ({ req, user, params }) =>
  updateLoan(user, params.id, await parseBody(req, loanUpdateSchema)),
);
