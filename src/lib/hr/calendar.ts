/**
 * IST calendar helpers for HR: months as "yyyy-MM", days as "yyyy-MM-dd".
 * India has no daylight saving, so a fixed +05:30 offset is exact.
 */
import { parseDateInputIST, toDateInputValue } from "@/lib/utils/date";

export const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const IST_OFFSET_MS = 330 * 60_000;

export function isMonthKey(value: unknown): value is string {
  return typeof value === "string" && MONTH_PATTERN.test(value);
}

/** "2026-11" for the IST month containing `date`. */
export function monthKeyOf(date: Date): string {
  return toDateInputValue(date).slice(0, 7);
}

/** "2026-11-27" for the IST day containing `date`. */
export function dayKeyOf(date: Date): string {
  return toDateInputValue(date);
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** First instant and last instant (inclusive) of an IST month. */
export function monthBounds(month: string): { start: Date; end: Date } {
  const start = parseDateInputIST(`${month}-01`);
  const end = new Date(parseDateInputIST(`${month}-${String(daysInMonth(month)).padStart(2, "0")}`).getTime() + 86_400_000 - 1);
  return { start, end };
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function formatMonthKey(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
}

export type MonthDay = { key: string; date: Date; weekday: number; day: number };

/** Every day of an IST month with its weekday (0 = Sunday). */
export function monthDays(month: string): MonthDay[] {
  const [y, m] = month.split("-").map(Number);
  return Array.from({ length: daysInMonth(month) }, (_, i) => {
    const key = `${month}-${String(i + 1).padStart(2, "0")}`;
    return { key, date: parseDateInputIST(key), weekday: new Date(Date.UTC(y, m - 1, i + 1)).getUTCDay(), day: i + 1 };
  });
}

/** Days from `from` to `to` inclusive ("yyyy-MM-dd" keys). */
export function dayRange(fromKey: string, toKey: string): MonthDay[] {
  const out: MonthDay[] = [];
  let t = parseDateInputIST(fromKey).getTime();
  const end = parseDateInputIST(toKey).getTime();
  for (let i = 0; t <= end && i < 400; i++, t += 86_400_000) {
    const date = new Date(t);
    const key = toDateInputValue(date);
    const [y, m, d] = key.split("-").map(Number);
    out.push({ key, date, weekday: new Date(Date.UTC(y, m - 1, d)).getUTCDay(), day: d });
  }
  return out;
}

/** Minutes since IST midnight for an instant. */
export function istMinuteOfDay(date: Date): number {
  const shifted = new Date(date.getTime() + IST_OFFSET_MS);
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
}

/** "09:30" → 570. */
export function parseTimeOfDay(value: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) throw new RangeError(`Expected HH:mm, got "${value}"`);
  return Number(match[1]) * 60 + Number(match[2]);
}

/** The instant of an IST wall-clock time on a given IST day: ("2026-11-27", "09:30") → Date. */
export function istDateTime(dayKey: string, time: string): Date {
  return new Date(`${dayKey}T${time}:00+05:30`);
}

/** Start month (1–12) based leave year containing a day, e.g. Jan-based → "2026-01-01".."2026-12-31". */
export function leaveYearBounds(dayKey: string, startMonth: number): { fromKey: string; toKey: string; label: string } {
  const [y, m] = dayKey.split("-").map(Number);
  const startYear = m >= startMonth ? y : y - 1;
  const from = `${startYear}-${String(startMonth).padStart(2, "0")}-01`;
  const endMonth = shiftMonth(`${startYear}-${String(startMonth).padStart(2, "0")}`, 11);
  const to = `${endMonth}-${String(daysInMonth(endMonth)).padStart(2, "0")}`;
  const label = startMonth === 1 ? String(startYear) : `${startYear}–${String((startYear + 1) % 100).padStart(2, "0")}`;
  return { fromKey: from, toKey: to, label };
}
