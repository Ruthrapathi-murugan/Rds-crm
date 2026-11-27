import { Schema } from "mongoose";
import { basisPointsField, objectIdRef, trimmedString } from "./_shared";
import { defineModel, type LeanDoc } from "./model";

const timeOfDay = (fallback: string) => ({
  type: String,
  default: fallback,
  match: [/^([01]\d|2[0-3]):[0-5]\d$/, "Use 24-hour HH:mm"],
});

const holidaySchema = new Schema(
  {
    date: { type: Date, required: true },
    name: trimmedString(120, true),
  },
  { _id: false },
);

const minutes = (fallback: number, max = 1440) => ({ type: Number, default: fallback, min: 0, max });

/**
 * Single document (key "default") with editable HR and accounting rules.
 * Every payroll and attendance calculation reads these values — nothing
 * about working hours, quotas or overtime is hard-coded.
 */
const accountsSettingsSchema = new Schema(
  {
    key: { type: String, required: true, unique: true, default: "default" },
    hr: {
      type: new Schema(
        {
          workdayStart: timeOfDay("09:30"),
          workdayEnd: timeOfDay("18:30"),
          /** Check-in later than start + grace counts as late. */
          graceMinutes: minutes(10, 240),
          /** Worked minutes needed for a full day; below this (but ≥ half-day minimum) is a half day. */
          fullDayMinutes: minutes(480),
          halfDayMinutes: minutes(240),
          /** JavaScript weekday numbers (0 = Sunday) that are weekly offs. */
          weeklyOffDays: { type: [Number], default: [0] },
          overtimeEnabled: { type: Boolean, default: true },
          /** Overtime counts only beyond this many minutes past the scheduled end. */
          overtimeThresholdMinutes: minutes(30, 600),
          /** Overtime pay rate as a multiple of the hourly rate, in basis points (10000 = 1×, 15000 = 1.5×). */
          overtimeRateBps: { type: Number, default: 10_000, min: 0, max: 50_000 },
          /** Annual leave quota per leave type. */
          casualLeaveQuota: { type: Number, default: 12, min: 0, max: 365 },
          sickLeaveQuota: { type: Number, default: 6, min: 0, max: 365 },
          paidLeaveQuota: { type: Number, default: 12, min: 0, max: 365 },
          /** Month (1–12) when the leave year starts; 1 = calendar year, 4 = financial year. */
          leaveYearStartMonth: { type: Number, default: 1, min: 1, max: 12 },
          holidays: { type: [holidaySchema], default: [] },
          allowSelfCheckIn: { type: Boolean, default: true },
        },
        { _id: false },
      ),
      default: {},
    },
    accounting: {
      type: new Schema(
        {
          /** Used when a receipt or payment does not name an account. */
          defaultBankAccount: objectIdRef("FinancialAccount"),
          defaultCashAccount: objectIdRef("FinancialAccount"),
          /** Expenses at or below this amount (paise) skip approval; 0 = every expense needs approval. */
          expenseAutoApproveLimitPaise: { type: Number, default: 0, min: 0 },
          /** Default GST rate suggested on expenses. */
          defaultExpenseGstRateBps: { ...basisPointsField, required: false, default: 0 },
        },
        { _id: false },
      ),
      default: {},
    },
  },
  { timestamps: true },
);

export type AccountsSettingsDoc = LeanDoc<typeof accountsSettingsSchema>;
export const AccountsSettingsModel = defineModel("AccountsSettings", accountsSettingsSchema);
