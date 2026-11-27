import { apiRoute, parseBody } from "@/lib/api/handler";
import { employeeDocumentSchema } from "@/lib/validations/employee";
import { addEmployeeDocument } from "@/services/hr/employee.service";

export const POST = apiRoute({ permission: "hr:write" }, async ({ req, user, params }) => {
  return addEmployeeDocument(user, params.id, await parseBody(req, employeeDocumentSchema));
});
