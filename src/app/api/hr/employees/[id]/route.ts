import { apiRoute, parseBody } from "@/lib/api/handler";
import { NotFoundError } from "@/lib/errors";
import { employeeFormSchema } from "@/lib/validations/employee";
import { getEmployee, updateEmployee } from "@/services/hr/employee.service";

export const GET = apiRoute({ permission: "hr:read" }, async ({ user, params }) => {
  const employee = await getEmployee(user, params.id);
  if (!employee) throw new NotFoundError("Employee");
  return employee;
});

export const PUT = apiRoute({ permission: "hr:write" }, async ({ req, user, params }) => {
  return updateEmployee(user, params.id, await parseBody(req, employeeFormSchema));
});
