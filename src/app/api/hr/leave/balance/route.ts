import { apiRoute } from "@/lib/api/handler";
import { getLeaveBalances } from "@/services/hr/leave.service";

/** Leave balances for the current leave year (own, or `?employee=` for approvers). */
export const GET = apiRoute({}, async ({ req, user }) => getLeaveBalances(user, req.nextUrl.searchParams.get("employee")));
