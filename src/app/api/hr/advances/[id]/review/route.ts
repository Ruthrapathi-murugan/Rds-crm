import { apiRoute, parseBody } from "@/lib/api/handler";
import { advanceReviewSchema } from "@/lib/validations/advance";
import { reviewAdvance } from "@/services/hr/advance.service";

export const POST = apiRoute({ permission: "advances:approve" }, async ({ req, user, params }) =>
  reviewAdvance(user, params.id, await parseBody(req, advanceReviewSchema)),
);
