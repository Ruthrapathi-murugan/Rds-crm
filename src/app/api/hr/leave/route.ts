import { apiRoute, parseBody } from "@/lib/api/handler";
import { LEAVE_STATUSES, LEAVE_TYPES } from "@/lib/constants";
import { enumParam, parseListParams } from "@/lib/list-params";
import { leaveApplySchema } from "@/lib/validations/leave";
import { applyLeave, LEAVE_SORTS, listLeaves } from "@/services/hr/leave.service";

/** Leave requests: approvers see everyone's, others only their own. */
export const GET = apiRoute({}, async ({ req, user }) => {
  const sp = Object.fromEntries(req.nextUrl.searchParams);
  const params = parseListParams(sp, { sortable: LEAVE_SORTS, defaultSort: "fromDate" });
  return listLeaves(user, params, {
    status: enumParam(sp, "status", LEAVE_STATUSES),
    type: enumParam(sp, "type", LEAVE_TYPES),
    employee: sp.employee,
  });
});

/** Apply for leave (own, or on behalf of an employee with leave:approve). */
export const POST = apiRoute({}, async ({ req, user }) => {
  return applyLeave(user, await parseBody(req, leaveApplySchema));
});
