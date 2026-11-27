import { apiRoute, parseBody } from "@/lib/api/handler";
import { leaveReviewSchema } from "@/lib/validations/leave";
import { reviewLeave } from "@/services/hr/leave.service";

export const POST = apiRoute({ permission: "leave:approve" }, async ({ req, user, params }) => {
  return reviewLeave(user, params.id, await parseBody(req, leaveReviewSchema));
});
