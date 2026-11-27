import { apiRoute } from "@/lib/api/handler";
import { ForbiddenError } from "@/lib/errors";
import { hasAnyPermission } from "@/lib/permissions";
import { employeeOptions } from "@/services/hr/employee.service";

/** Employee picker for HR, payroll, accounts and approvers. `?inactive=1` includes former employees. */
export const GET = apiRoute({}, async ({ req, user }) => {
  if (!hasAnyPermission(user, ["hr:read", "payroll:read", "accounts:read", "attendance:manage", "leave:approve", "advances:approve"])) {
    throw new ForbiddenError();
  }
  const sp = req.nextUrl.searchParams;
  return employeeOptions(sp.get("q") ?? "", sp.get("inactive") === "1");
});
