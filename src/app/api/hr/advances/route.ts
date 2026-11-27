import { apiRoute, parseBody } from "@/lib/api/handler";
import { advanceRequestSchema } from "@/lib/validations/advance";
import { requestAdvance } from "@/services/hr/advance.service";

/** Any signed-in employee may request an advance for themselves; HR may enter one for any employee (checked in the service). */
export const POST = apiRoute({}, async ({ req, user }) => requestAdvance(user, await parseBody(req, advanceRequestSchema)));
