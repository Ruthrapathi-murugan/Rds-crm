import { apiRoute, parseBody } from "@/lib/api/handler";
import { punchSchema } from "@/lib/validations/attendance";
import { punch, todayAttendance } from "@/services/hr/attendance.service";

/** The signed-in employee's own attendance for today. */
export const GET = apiRoute({}, async ({ user }) => todayAttendance(user));

/** Self-service check-in / check-out at the server's clock. */
export const POST = apiRoute({}, async ({ req, user }) => {
  const { action } = await parseBody(req, punchSchema);
  return punch(user, action);
});
