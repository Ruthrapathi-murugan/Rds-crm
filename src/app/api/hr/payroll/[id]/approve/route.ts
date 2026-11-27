import { apiRoute } from "@/lib/api/handler";
import { approvePayslip } from "@/services/hr/payroll.service";

export const POST = apiRoute({ permission: "payroll:approve" }, async ({ user, params }) => approvePayslip(user, params.id));
