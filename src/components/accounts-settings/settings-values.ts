import type { AccountingSettingsInput, HrSettingsInput } from "@/lib/validations/accounts-settings";
import { paiseToInput } from "@/lib/utils/money";
import type { AccountingSettings, HrSettings } from "@/services/accounts/settings.service";

/** Saved settings → form strings (shared by the server page and the forms). */
export function hrSettingsToForm(s: HrSettings): HrSettingsInput {
  return {
    workdayStart: s.workdayStart,
    workdayEnd: s.workdayEnd,
    graceMinutes: String(s.graceMinutes),
    fullDayMinutes: String(s.fullDayMinutes),
    halfDayMinutes: String(s.halfDayMinutes),
    weeklyOffDays: s.weeklyOffDays,
    overtimeEnabled: s.overtimeEnabled,
    overtimeThresholdMinutes: String(s.overtimeThresholdMinutes),
    overtimeRate: String(s.overtimeRateBps / 10_000),
    casualLeaveQuota: String(s.casualLeaveQuota),
    sickLeaveQuota: String(s.sickLeaveQuota),
    paidLeaveQuota: String(s.paidLeaveQuota),
    leaveYearStartMonth: String(s.leaveYearStartMonth),
    allowSelfCheckIn: s.allowSelfCheckIn,
    holidays: s.holidays.map((h) => ({ date: h.date, name: h.name })),
  };
}

export function accountingSettingsToForm(s: AccountingSettings): AccountingSettingsInput {
  return {
    defaultBankAccount: s.defaultBankAccountId ?? "",
    defaultCashAccount: s.defaultCashAccountId ?? "",
    expenseAutoApproveLimit: paiseToInput(s.expenseAutoApproveLimitPaise),
    defaultExpenseGstRate: s.defaultExpenseGstRateBps ? String(s.defaultExpenseGstRateBps / 100) : "",
  };
}
