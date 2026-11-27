import { apiRoute, parseBody } from "@/lib/api/handler";
import { employeeStatusSchema } from "@/lib/validations/employee";
import { setEmployeeActive } from "@/services/hr/employee.service";

/** Deactivate (resigned / terminated, with exit date) or reactivate an employee. */
export const POST = apiRoute({ permission: "hr:write" }, async ({ req, user, params }) => {
  return setEmployeeActive(user, params.id, await parseBody(req, employeeStatusSchema));
});
