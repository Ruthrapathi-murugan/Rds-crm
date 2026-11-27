/**
 * Attendance rules. Pure functions driven entirely by HR settings, so they
 * are unit-tested and nothing about working hours is hard-coded.
 */
import type { AttendanceStatus, LeaveType } from "@/lib/constants";
import { istMinuteOfDay, monthDays, parseTimeOfDay } from "./calendar";

export type AttendanceRules = {
  workdayStart: string;
  workdayEnd: string;
  graceMinutes: number;
  fullDayMinutes: number;
  halfDayMinutes: number;
  overtimeEnabled: boolean;
  overtimeThresholdMinutes: number;
};

export type Timings = {
  workedMinutes: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  overtimeMinutes: number;
  /** Status implied by the hours worked (an admin may still override it). */
  status: Extract<AttendanceStatus, "present" | "half_day" | "absent">;
};

/**
 * Late arrival, early departure, overtime and status from check-in/out.
 * - Late: check-in after start + grace; counted from the scheduled start.
 * - Early departure: check-out before the scheduled end.
 * - Overtime: minutes after the scheduled end, only beyond the threshold.
 * - Status: full-day minutes → present; half-day minutes → half day; less → absent.
 *   With no check-out yet the day is provisionally present.
 */
export function computeTimings(checkInAt: Date, checkOutAt: Date | null, rules: AttendanceRules): Timings {
  const start = parseTimeOfDay(rules.workdayStart);
  const end = parseTimeOfDay(rules.workdayEnd);
  const inMin = istMinuteOfDay(checkInAt);
  const lateMinutes = inMin > start + rules.graceMinutes ? inMin - start : 0;
  if (!checkOutAt) return { workedMinutes: 0, lateMinutes, earlyLeaveMinutes: 0, overtimeMinutes: 0, status: "present" };

  const workedMinutes = Math.max(0, Math.floor((checkOutAt.getTime() - checkInAt.getTime()) / 60_000));
  // Minutes of the check-out time on the check-in day's clock (a check-out after midnight continues past 1440).
  const outMin = inMin + workedMinutes;
  const earlyLeaveMinutes = outMin < end ? end - outMin : 0;
  const beyond = outMin - end;
  const overtimeMinutes = rules.overtimeEnabled && beyond > rules.overtimeThresholdMinutes ? beyond : 0;
  const status = workedMinutes >= rules.fullDayMinutes ? "present" : workedMinutes >= rules.halfDayMinutes ? "half_day" : "absent";
  return { workedMinutes, lateMinutes, earlyLeaveMinutes, overtimeMinutes, status };
}

export type DayRecord = {
  dateKey: string;
  status: AttendanceStatus;
  lateMinutes?: number;
  overtimeMinutes?: number;
  /** For "leave" days: the leave type and whether it covered a half day only. */
  leave?: { type: LeaveType; fraction: 1 | 0.5 } | null;
};

export type MonthContext = {
  month: string;
  weeklyOffDays: readonly number[];
  /** Holiday dates ("yyyy-MM-dd"). */
  holidays: ReadonlySet<string> | readonly string[];
  joiningKey: string;
  exitKey?: string | null;
  /** Days after today have not happened yet and are never counted as absent. */
  todayKey: string;
};

export type AttendanceMonthSummary = {
  calendarDays: number;
  /** Scheduled working days in the month (excludes weekly offs and holidays) — the salary divisor. */
  workingDays: number;
  /** Working days before joining or after leaving. */
  notEmployedDays: number;
  presentDays: number;
  halfDays: number;
  absentDays: number;
  paidLeaveDays: number;
  unpaidLeaveDays: number;
  holidays: number;
  weeklyOffs: number;
  /** Working days still to come this month. */
  upcomingDays: number;
  /** Working days with no record that have passed (counted inside absentDays). */
  unmarkedDays: number;
  lateDays: number;
  overtimeMinutes: number;
  /** Working days paid in full: workingDays − absences − half of half days − unpaid leave − not employed. */
  payableDays: number;
};

/**
 * Totals for one employee and month. Working days with no record are
 * absent once they have passed (and the employee had joined).
 */
export function summarizeMonth(records: readonly DayRecord[], ctx: MonthContext): AttendanceMonthSummary {
  const holidays = ctx.holidays instanceof Set ? ctx.holidays : new Set(ctx.holidays as readonly string[]);
  const byDay = new Map(records.map((r) => [r.dateKey, r]));
  const s: AttendanceMonthSummary = {
    calendarDays: 0,
    workingDays: 0,
    notEmployedDays: 0,
    presentDays: 0,
    halfDays: 0,
    absentDays: 0,
    paidLeaveDays: 0,
    unpaidLeaveDays: 0,
    holidays: 0,
    weeklyOffs: 0,
    upcomingDays: 0,
    unmarkedDays: 0,
    lateDays: 0,
    overtimeMinutes: 0,
    payableDays: 0,
  };

  for (const day of monthDays(ctx.month)) {
    s.calendarDays++;
    const record = byDay.get(day.key);
    const isHoliday = holidays.has(day.key);
    const isWeeklyOff = ctx.weeklyOffDays.includes(day.weekday);
    const employed = day.key >= ctx.joiningKey && (!ctx.exitKey || day.key <= ctx.exitKey);

    if (record) {
      if ((record.lateMinutes ?? 0) > 0) s.lateDays++;
      s.overtimeMinutes += record.overtimeMinutes ?? 0;
    }

    if (isHoliday || isWeeklyOff) {
      if (isHoliday) s.holidays++;
      else s.weeklyOffs++;
      // Working on a day off counts as present (overtime already added above).
      if (record && employed && (record.status === "present" || record.status === "half_day")) {
        s.presentDays += record.status === "present" ? 1 : 0.5;
      }
      continue;
    }

    s.workingDays++;
    if (!employed) {
      s.notEmployedDays++;
      continue;
    }
    if (!record) {
      if (day.key > ctx.todayKey || day.key === ctx.todayKey) s.upcomingDays++;
      else {
        s.absentDays++;
        s.unmarkedDays++;
      }
      continue;
    }
    switch (record.status) {
      case "present":
        s.presentDays++;
        break;
      case "half_day":
        s.presentDays += 0.5;
        s.halfDays++;
        break;
      case "absent":
        s.absentDays++;
        break;
      case "leave": {
        const fraction = record.leave?.fraction ?? 1;
        if (record.leave?.type === "unpaid") s.unpaidLeaveDays += fraction;
        else s.paidLeaveDays += fraction;
        // The other half of a half-day leave was worked.
        if (fraction === 0.5) s.presentDays += 0.5;
        break;
      }
      // A working day marked holiday/weekly off by an admin is a paid day off.
      default:
        break;
    }
  }
  s.payableDays = Math.max(0, s.workingDays - s.absentDays - s.halfDays * 0.5 - s.unpaidLeaveDays - s.notEmployedDays);
  return s;
}
