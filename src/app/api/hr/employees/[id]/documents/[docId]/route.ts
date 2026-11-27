import { apiRoute } from "@/lib/api/handler";
import { removeEmployeeDocument } from "@/services/hr/employee.service";

export const DELETE = apiRoute({ permission: "hr:write" }, async ({ user, params }) => {
  return removeEmployeeDocument(user, params.id, params.docId);
});
