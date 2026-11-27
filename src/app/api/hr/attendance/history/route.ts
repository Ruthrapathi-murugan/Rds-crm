import { apiRoute } from "@/lib/api/handler";
import { ATTENDANCE_STATUSES } from "@/lib/constants";
import { enumParam, parseListParams } from "@/lib/list-params";
import { attendanceHistory } from "@/services/hr/attendance.service";

/** Attendance records; without attendance:manage only the caller's own. */
export const GET = apiRoute({}, async ({ req, user }) => {
  const sp = Object.fromEntries(req.nextUrl.searchParams);
  const params = parseListParams(sp, { sortable: ["date"] as const, defaultSort: "date" });
  return attendanceHistory(user, params, {
    employee: sp.employee,
    status: enumParam(sp, "status", ATTENDANCE_STATUSES),
    corrected: sp.corrected === "1",
  });
});
