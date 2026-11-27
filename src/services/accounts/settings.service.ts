import "server-only";
import type { ClientSession } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { AccountsSettingsModel } from "@/models/accounts-settings";

export type HrSettings = {
  workdayStart: string;
  workdayEnd: string;
  graceMinutes: number;
  fullDayMinutes: number;
  halfDayMinutes: number;
  weeklyOffDays: number[];
  overtimeEnabled: boolean;
  overtimeThresholdMinutes: number;
  overtimeRateBps: number;
  casualLeaveQuota: number;
  sickLeaveQuota: number;
  paidLeaveQuota: number;
  leaveYearStartMonth: number;
  /** Holiday dates as IST "yyyy-MM-dd" with their names. */
  holidays: { date: string; name: string }[];
  allowSelfCheckIn: boolean;
};

export type AccountingSettings = {
  defaultBankAccountId: string | null;
  defaultCashAccountId: string | null;
  expenseAutoApproveLimitPaise: number;
  defaultExpenseGstRateBps: number;
};

export type AccountsSettings = { hr: HrSettings; accounting: AccountingSettings; updatedAt: string | null };

export const DEFAULT_HR_SETTINGS: HrSettings = {
  workdayStart: "09:30",
  workdayEnd: "18:30",
  graceMinutes: 10,
  fullDayMinutes: 480,
  halfDayMinutes: 240,
  weeklyOffDays: [0],
  overtimeEnabled: true,
  overtimeThresholdMinutes: 30,
  overtimeRateBps: 10_000,
  casualLeaveQuota: 12,
  sickLeaveQuota: 6,
  paidLeaveQuota: 12,
  leaveYearStartMonth: 1,
  holidays: [],
  allowSelfCheckIn: true,
};

const toIstDay = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);

/** Reads the settings document (or defaults when none has been saved yet). */
export async function getAccountsSettings(session?: ClientSession): Promise<AccountsSettings> {
  await connectToDatabase();
  const doc = await AccountsSettingsModel.findOne({ key: "default" })
    .session(session ?? null)
    .lean();
  const hr = doc?.hr;
  const accounting = doc?.accounting;
  return {
    hr: {
      workdayStart: hr?.workdayStart ?? DEFAULT_HR_SETTINGS.workdayStart,
      workdayEnd: hr?.workdayEnd ?? DEFAULT_HR_SETTINGS.workdayEnd,
      graceMinutes: hr?.graceMinutes ?? DEFAULT_HR_SETTINGS.graceMinutes,
      fullDayMinutes: hr?.fullDayMinutes ?? DEFAULT_HR_SETTINGS.fullDayMinutes,
      halfDayMinutes: hr?.halfDayMinutes ?? DEFAULT_HR_SETTINGS.halfDayMinutes,
      weeklyOffDays: hr?.weeklyOffDays?.length ? [...hr.weeklyOffDays] : hr ? [] : DEFAULT_HR_SETTINGS.weeklyOffDays,
      overtimeEnabled: hr?.overtimeEnabled ?? DEFAULT_HR_SETTINGS.overtimeEnabled,
      overtimeThresholdMinutes: hr?.overtimeThresholdMinutes ?? DEFAULT_HR_SETTINGS.overtimeThresholdMinutes,
      overtimeRateBps: hr?.overtimeRateBps ?? DEFAULT_HR_SETTINGS.overtimeRateBps,
      casualLeaveQuota: hr?.casualLeaveQuota ?? DEFAULT_HR_SETTINGS.casualLeaveQuota,
      sickLeaveQuota: hr?.sickLeaveQuota ?? DEFAULT_HR_SETTINGS.sickLeaveQuota,
      paidLeaveQuota: hr?.paidLeaveQuota ?? DEFAULT_HR_SETTINGS.paidLeaveQuota,
      leaveYearStartMonth: hr?.leaveYearStartMonth ?? DEFAULT_HR_SETTINGS.leaveYearStartMonth,
      holidays: (hr?.holidays ?? [])
        .map((h) => ({ date: toIstDay(h.date), name: h.name }))
        .sort((a, b) => a.date.localeCompare(b.date)),
      allowSelfCheckIn: hr?.allowSelfCheckIn ?? DEFAULT_HR_SETTINGS.allowSelfCheckIn,
    },
    accounting: {
      defaultBankAccountId: accounting?.defaultBankAccount?.toString() ?? null,
      defaultCashAccountId: accounting?.defaultCashAccount?.toString() ?? null,
      expenseAutoApproveLimitPaise: accounting?.expenseAutoApproveLimitPaise ?? 0,
      defaultExpenseGstRateBps: accounting?.defaultExpenseGstRateBps ?? 0,
    },
    updatedAt: doc?.updatedAt?.toISOString() ?? null,
  };
}
