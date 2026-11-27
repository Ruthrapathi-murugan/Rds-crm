import { apiRoute } from "@/lib/api/handler";
import { ForbiddenError } from "@/lib/errors";
import { hasAnyPermission } from "@/lib/permissions";
import { advanceEmployeeOptions } from "@/services/hr/advance.service";

export const GET = apiRoute({}, async ({ req, user }) => {
  if (!hasAnyPermission(user, ["advances:approve", "payroll:manage"])) throw new ForbiddenError();
  return advanceEmployeeOptions(req.nextUrl.searchParams.get("q") ?? "");
});
