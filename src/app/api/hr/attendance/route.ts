import { apiRoute, parseBody } from "@/lib/api/handler";
import { markAttendanceSchema } from "@/lib/validations/attendance";
import { markAttendance } from "@/services/hr/attendance.service";

/** Admin entry or correction of one employee's day (corrections need a reason). */
export const POST = apiRoute({ permission: "attendance:manage" }, async ({ req, user }) => {
  return markAttendance(user, await parseBody(req, markAttendanceSchema));
});
