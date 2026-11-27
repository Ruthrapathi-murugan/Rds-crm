import { apiRoute } from "@/lib/api/handler";
import { cancelAdvance } from "@/services/hr/advance.service";

/** The employee (own request) or an approver; checked in the service. */
export const POST = apiRoute({}, async ({ user, params }) => cancelAdvance(user, params.id));
