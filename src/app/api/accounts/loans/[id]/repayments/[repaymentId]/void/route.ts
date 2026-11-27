import { apiRoute, parseBody } from "@/lib/api/handler";
import { cancelRecordSchema } from "@/lib/validations/income";
import { voidLoanRepayment } from "@/services/accounts/loan.service";

export const POST = apiRoute({ permission: "accounts:write" }, async ({ req, user, params }) =>
  voidLoanRepayment(user, params.id, params.repaymentId, (await parseBody(req, cancelRecordSchema)).reason),
);
