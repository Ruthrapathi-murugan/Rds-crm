import { apiRoute } from "@/lib/api/handler";
import { cancelLeave } from "@/services/hr/leave.service";

/** Own pending request, or (approvers) any pending/approved request. Checked in the service. */
export const POST = apiRoute({}, async ({ user, params }) => cancelLeave(user, params.id));
