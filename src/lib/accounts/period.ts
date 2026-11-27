/**
 * Reporting periods for the Accounts dashboard and GST: day, week (Monday
 * start), month, quarter (Indian financial-year quarters: Apr–Jun, Jul–Sep,
 * Oct–Dec, Jan–Mar) and financial year (April–March). Every boundary is an
 * Asia/Kolkata calendar day, independent of the server timezone.
 */
import { daysInMonth, shiftMonth } from "@/lib/hr/calendar";
import { endOfDayIST, formatDate, parseDateInputIST, toDateInputValue } from "@/lib/utils/date";

export const PERIODS = ["day", "week", "month", "quarter", "year"] as const;
export type Period = (typeof PERIODS)[number];
export const PERIOD_LABELS: Record<Period, string> = {
  day: "Day",
  week: "Week",
  month: "Month",
  quarter: "Quarter",
  year: "Financial year",
};

export type ResolvedPeriod = {
  period: Period;
  /** Anchor day ("yyyy-MM-dd") the period was resolved from. */
  anchor: string;
  from: Date;
  to: Date;
  fromKey: string;
  toKey: string;
  label: string;
};

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

export function isPeriod(value: unknown): value is Period {
  return typeof value === "string" && (PERIODS as readonly string[]).includes(value);
}

function addDays(key: string, days: number) {
  return toDateInputValue(new Date(parseDateInputIST(key).getTime() + days * 86_400_000));
}

function weekdayOf(key: string) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

const lastDayOf = (month: string) => `${month}-${String(daysInMonth(month)).padStart(2, "0")}`;
const monthLabel = (month: string, opts: Intl.DateTimeFormatOptions = { month: "short" }) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-IN", { ...opts, timeZone: "UTC" });
};

/** First month ("yyyy-MM") of the Indian financial year containing the month. */
export function fyStartMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${m >= 4 ? y : y - 1}-04`;
}

export function fyLabel(month: string): string {
  const start = Number(fyStartMonth(month).slice(0, 4));
  return `FY ${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

/** First month of the FY quarter containing the month. */
export function quarterStartMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const offset = (m - 4 + 12) % 12; // months since April
  return shiftMonth(`${y}-${String(m).padStart(2, "0")}`, -(offset % 3));
}

/** Q1 = Apr–Jun … Q4 = Jan–Mar. */
export function quarterNumber(month: string): number {
  const m = Number(month.slice(5, 7));
  return Math.floor(((m - 4 + 12) % 12) / 3) + 1;
}

export function resolvePeriod(period: Period, anchorInput?: string | Date | null): ResolvedPeriod {
  const anchor =
    anchorInput instanceof Date
      ? toDateInputValue(anchorInput)
      : typeof anchorInput === "string" && DATE_KEY.test(anchorInput) && !Number.isNaN(parseDateInputIST(anchorInput).getTime())
        ? anchorInput
        : toDateInputValue(new Date());
  const month = anchor.slice(0, 7);
  let fromKey: string;
  let toKey: string;
  let label: string;
  switch (period) {
    case "day":
      fromKey = toKey = anchor;
      label = formatDate(parseDateInputIST(anchor));
      break;
    case "week": {
      fromKey = addDays(anchor, -((weekdayOf(anchor) + 6) % 7));
      toKey = addDays(fromKey, 6);
      label = `Week of ${formatDate(parseDateInputIST(fromKey))}`;
      break;
    }
    case "month":
      fromKey = `${month}-01`;
      toKey = lastDayOf(month);
      label = monthLabel(month, { month: "long", year: "numeric" });
      break;
    case "quarter": {
      const start = quarterStartMonth(month);
      const end = shiftMonth(start, 2);
      fromKey = `${start}-01`;
      toKey = lastDayOf(end);
      label = `Q${quarterNumber(month)} ${fyLabel(month)} (${monthLabel(start)}–${monthLabel(end, { month: "short", year: "numeric" })})`;
      break;
    }
    default: {
      const start = fyStartMonth(month);
      fromKey = `${start}-01`;
      toKey = lastDayOf(shiftMonth(start, 11));
      label = fyLabel(month);
    }
  }
  return {
    period,
    anchor,
    from: parseDateInputIST(fromKey),
    to: endOfDayIST(parseDateInputIST(toKey)),
    fromKey,
    toKey,
    label,
  };
}

/** Anchor day moved by whole periods (used by previous / next buttons). */
export function shiftAnchor(period: Period, anchor: string, delta: number): string {
  switch (period) {
    case "day":
      return addDays(anchor, delta);
    case "week":
      return addDays(anchor, delta * 7);
    default: {
      const months = period === "month" ? delta : period === "quarter" ? delta * 3 : delta * 12;
      const target = shiftMonth(anchor.slice(0, 7), months);
      const day = Math.min(Number(anchor.slice(8, 10)), daysInMonth(target));
      return `${target}-${String(day).padStart(2, "0")}`;
    }
  }
}

/**
 * Months ("yyyy-MM") for trend charts: the whole financial year for a year
 * period, otherwise the six months ending with the period's last month.
 */
export function trendMonths(resolved: ResolvedPeriod): string[] {
  const endMonth = resolved.toKey.slice(0, 7);
  if (resolved.period === "year") return Array.from({ length: 12 }, (_, i) => shiftMonth(resolved.fromKey.slice(0, 7), i));
  return Array.from({ length: 6 }, (_, i) => shiftMonth(endMonth, i - 5));
}

/** Instant range covering whole months ("yyyy-MM" inclusive). */
export function monthsRange(months: readonly string[]): { from: Date; to: Date } {
  return {
    from: parseDateInputIST(`${months[0]}-01`),
    to: endOfDayIST(parseDateInputIST(lastDayOf(months[months.length - 1]))),
  };
}

export function shortMonthLabel(month: string): string {
  return monthLabel(month, { month: "short", year: "2-digit" });
}
