import "server-only";
import { Types } from "mongoose";
import { BadRequestError } from "@/lib/errors";
import { connectToDatabase } from "@/lib/mongodb";
import { formatINR } from "@/lib/utils/money";
import type { AccountingSettingsData, HrSettingsData } from "@/lib/validations/accounts-settings";
import { AccountsSettingsModel } from "@/models/accounts-settings";
import { FinancialAccountModel } from "@/models/financial-account";
import type { SessionUser } from "@/types";
import { logActivity } from "../activity.service";

/** Saves the HR rules used by attendance, leave and payroll calculations. */
export async function updateHrSettings(user: SessionUser, data: HrSettingsData) {
  await connectToDatabase();
  const hr = {
    workdayStart: data.workdayStart,
    workdayEnd: data.workdayEnd,
    graceMinutes: data.graceMinutes,
    fullDayMinutes: data.fullDayMinutes,
    halfDayMinutes: data.halfDayMinutes,
    weeklyOffDays: data.weeklyOffDays,
    overtimeEnabled: data.overtimeEnabled,
    overtimeThresholdMinutes: data.overtimeThresholdMinutes,
    overtimeRateBps: data.overtimeRate,
    casualLeaveQuota: data.casualLeaveQuota,
    sickLeaveQuota: data.sickLeaveQuota,
    paidLeaveQuota: data.paidLeaveQuota,
    leaveYearStartMonth: data.leaveYearStartMonth,
    allowSelfCheckIn: data.allowSelfCheckIn,
    holidays: [...data.holidays].sort((a, b) => a.date.getTime() - b.date.getTime()),
  };
  await AccountsSettingsModel.updateOne({ key: "default" }, { $set: { hr } }, { upsert: true, runValidators: true });
  await logActivity({
    actor: user,
    action: "accounts_settings.hr_updated",
    entityType: "accounts_settings",
    message: `Updated HR rules (working hours ${data.workdayStart}–${data.workdayEnd}, ${data.holidays.length} holidays)`,
    sensitive: true,
  });
  return { ok: true };
}

async function assertMoneyAccount(id: string | null, type: "bank" | "cash", field: string) {
  if (!id) return undefined;
  const account = await FinancialAccountModel.findById(id).lean();
  if (!account || !account.isActive || account.type !== type) {
    throw new BadRequestError("Choose an active account of the right type.", {
      [field]: [type === "bank" ? "Choose an active bank account" : "Choose an active cash account"],
    });
  }
  return account._id;
}

/** Saves default accounts and expense rules. */
export async function updateAccountingSettings(user: SessionUser, data: AccountingSettingsData) {
  await connectToDatabase();
  const bank = await assertMoneyAccount(data.defaultBankAccount, "bank", "defaultBankAccount");
  const cash = await assertMoneyAccount(data.defaultCashAccount, "cash", "defaultCashAccount");
  const set: Record<string, unknown> = {
    "accounting.expenseAutoApproveLimitPaise": data.expenseAutoApproveLimit,
    "accounting.defaultExpenseGstRateBps": data.defaultExpenseGstRate,
  };
  const unset: Record<string, ""> = {};
  if (bank) set["accounting.defaultBankAccount"] = bank;
  else unset["accounting.defaultBankAccount"] = "";
  if (cash) set["accounting.defaultCashAccount"] = cash;
  else unset["accounting.defaultCashAccount"] = "";
  await AccountsSettingsModel.updateOne(
    { key: "default" },
    { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
    { upsert: true },
  );
  await logActivity({
    actor: user,
    action: "accounts_settings.accounting_updated",
    entityType: "accounts_settings",
    message: `Updated accounting settings (expense auto-approve limit ${formatINR(data.expenseAutoApproveLimit)})`,
    sensitive: true,
  });
  return { ok: true };
}

/** Makes a bank/cash account the default for its type. */
export async function setDefaultMoneyAccountSetting(user: SessionUser, accountId: string) {
  await connectToDatabase();
  if (!Types.ObjectId.isValid(accountId)) throw new BadRequestError("Choose an account.");
  const account = await FinancialAccountModel.findById(accountId).lean();
  if (!account || !account.isActive) throw new BadRequestError("Only an active account can be the default.");
  const field = account.type === "cash" ? "accounting.defaultCashAccount" : "accounting.defaultBankAccount";
  await AccountsSettingsModel.updateOne({ key: "default" }, { $set: { [field]: account._id } }, { upsert: true });
  await logActivity({
    actor: user,
    action: "banking.default_set",
    entityType: "financial_account",
    entityId: account._id,
    entityLabel: account.name,
    message: `Made ${account.name} the default ${account.type === "cash" ? "cash" : "bank"} account`,
    sensitive: true,
  });
  return { ok: true };
}
