import { apiRoute, parseBody } from "@/lib/api/handler";
import { bulkAttendanceSchema } from "@/lib/validations/attendance";
import { bulkMarkAttendance } from "@/services/hr/attendance.service";

/** Marks every listed employee without a record for the day. Never overwrites existing records. */
export const POST = apiRoute({ permission: "attendance:manage" }, async ({ req, user }) => {
  return bulkMarkAttendance(user, await parseBody(req, bulkAttendanceSchema));
});
