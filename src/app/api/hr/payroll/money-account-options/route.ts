import { apiRoute } from "@/lib/api/handler";
import { moneyAccountOptions } from "@/services/accounts/money-accounts";

/** Bank/cash accounts for salary and advance payment forms. */
export const GET = apiRoute({ permission: "payroll:pay" }, async () => moneyAccountOptions());
