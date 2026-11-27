import { apiRoute } from "@/lib/api/handler";
import { recalculatePayslip } from "@/services/hr/payroll.service";

export const POST = apiRoute({ permission: "payroll:manage" }, async ({ user, params }) => recalculatePayslip(user, params.id));
