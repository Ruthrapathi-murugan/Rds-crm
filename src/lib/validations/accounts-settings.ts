import { z } from "zod";
import { rupeesToPaise } from "@/lib/utils/money";
import { dateInput, moneyInput, optionalObjectId, requiredText } from "./common";

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use 24-hour time, e.g. 09:30");

/** Whole number typed into a form (string) or sent as a number. */
const wholeNumber = (label: string, min: number, max: number) =>
  z.union([z.string(), z.number()]).transform((value, ctx) => {
    const n = typeof value === "number" ? value : value.trim() === "" ? NaN : Number(value);
    if (!Number.isInteger(n) || n < min || n > max) {
      ctx.addIssue({ code: "custom", message: `${label} must be a whole number from ${min} to ${max}` });
      return z.NEVER;
    }
    return n;
  });

/** "1.5" (× hourly rate) → 15000 basis points. */
const multiplierInput = z.union([z.string(), z.number()]).transform((value, ctx) => {
  try {
    const bps = rupeesToPaise(value) * 100; // two decimals → hundredths × 100 = bps
    if (bps < 0 || bps > 50_000) throw new RangeError();
    return bps;
  } catch {
    ctx.addIssue({ code: "custom", message: "Enter a multiplier from 0 to 5, e.g. 1.5" });
    return z.NEVER;
  }
});

/** Optional percentage ("" → 0) as basis points. */
const optionalPercent = z
  .union([z.string(), z.number()])
  .optional()
  .transform((value, ctx) => {
    if (value === undefined || value === "") return 0;
    try {
      const bps = rupeesToPaise(value);
      if (bps < 0 || bps > 10_000) throw new RangeError();
      return bps;
    } catch {
      ctx.addIssue({ code: "custom", message: "Enter a percentage between 0 and 100" });
      return z.NEVER;
    }
  });

export const hrSettingsSchema = z
  .object({
    workdayStart: time,
    workdayEnd: time,
    graceMinutes: wholeNumber("Grace period", 0, 240),
    fullDayMinutes: wholeNumber("Full-day minutes", 1, 1440),
    halfDayMinutes: wholeNumber("Half-day minutes", 1, 1440),
    weeklyOffDays: z
      .array(z.number().int().min(0).max(6))
      .max(6, "At least one day of the week must be a working day")
      .transform((days) => [...new Set(days)].sort()),
    overtimeEnabled: z.boolean(),
    overtimeThresholdMinutes: wholeNumber("Overtime threshold", 0, 600),
    overtimeRate: multiplierInput,
    casualLeaveQuota: wholeNumber("Casual leave", 0, 365),
    sickLeaveQuota: wholeNumber("Sick leave", 0, 365),
    paidLeaveQuota: wholeNumber("Paid leave", 0, 365),
    leaveYearStartMonth: wholeNumber("Leave year start", 1, 12),
    allowSelfCheckIn: z.boolean(),
    holidays: z
      .array(z.object({ date: dateInput, name: requiredText("Holiday name", 120) }))
      .max(100, "At most 100 holidays"),
  })
  .refine((v) => v.workdayEnd > v.workdayStart, { path: ["workdayEnd"], message: "End time must be after the start time" })
  .refine((v) => v.halfDayMinutes <= v.fullDayMinutes, {
    path: ["halfDayMinutes"],
    message: "Half-day minutes cannot exceed full-day minutes",
  })
  .superRefine((v, ctx) => {
    const seen = new Set<number>();
    v.holidays.forEach((h, i) => {
      const t = h.date.getTime();
      if (seen.has(t)) ctx.addIssue({ code: "custom", path: ["holidays", i, "date"], message: "This date is already a holiday" });
      seen.add(t);
    });
  });
export type HrSettingsInput = z.input<typeof hrSettingsSchema>;
export type HrSettingsData = z.output<typeof hrSettingsSchema>;

export const accountingSettingsSchema = z.object({
  defaultBankAccount: optionalObjectId,
  defaultCashAccount: optionalObjectId,
  expenseAutoApproveLimit: moneyInput,
  defaultExpenseGstRate: optionalPercent,
});
export type AccountingSettingsInput = z.input<typeof accountingSettingsSchema>;
export type AccountingSettingsData = z.output<typeof accountingSettingsSchema>;
