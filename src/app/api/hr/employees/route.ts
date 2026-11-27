import { apiRoute, parseBody } from "@/lib/api/handler";
import { EMPLOYMENT_STATUSES } from "@/lib/constants";
import { enumParam, parseListParams } from "@/lib/list-params";
import { employeeFormSchema } from "@/lib/validations/employee";
import { createEmployee, EMPLOYEE_SORTS, listEmployees } from "@/services/hr/employee.service";

export const GET = apiRoute({ permission: "hr:read" }, async ({ req, user }) => {
  const sp = Object.fromEntries(req.nextUrl.searchParams);
  const params = parseListParams(sp, { sortable: EMPLOYEE_SORTS, defaultSort: "fullName", defaultDir: "asc" });
  return listEmployees(user, params, {
    status: enumParam(sp, "status", EMPLOYMENT_STATUSES),
    department: sp.department || undefined,
    list: enumParam(sp, "list", ["active", "inactive", "all"] as const),
  });
});

export const POST = apiRoute({ permission: "hr:write" }, async ({ req, user }) => {
  return createEmployee(user, await parseBody(req, employeeFormSchema));
});
