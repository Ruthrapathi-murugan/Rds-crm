import Link from "next/link";
import { ATTENDANCE_STATUS_LABELS, ATTENDANCE_STATUSES, LEAVE_TYPE_LABELS, WEEKDAY_LABELS, type LeaveType } from "@/lib/constants";
import { cn } from "@/lib/utils";
import { formatTime } from "@/lib/utils/date";
import type { CalendarDay } from "@/services/hr/attendance.service";

/** Short codes shown in each day cell so status never depends on colour alone. */
const CODES = { present: "P", absent: "A", half_day: "½", leave: "L", holiday: "H", weekly_off: "W" } as const;
const CELL: Record<keyof typeof CODES, string> = {
  present: "bg-emerald-50 text-emerald-900 ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-500/30",
  absent: "bg-red-50 text-red-900 ring-red-200 dark:bg-red-500/15 dark:text-red-200 dark:ring-red-500/30",
  half_day: "bg-amber-50 text-amber-900 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-500/30",
  leave: "bg-violet-50 text-violet-900 ring-violet-200 dark:bg-violet-500/15 dark:text-violet-200 dark:ring-violet-500/30",
  holiday: "bg-sky-50 text-sky-900 ring-sky-200 dark:bg-sky-500/15 dark:text-sky-200 dark:ring-sky-500/30",
  weekly_off: "bg-muted text-muted-foreground ring-border",
};

function cellState(day: CalendarDay): { code: string; label: string; tone: keyof typeof CODES | "none" | "upcoming" | "unmarked" } {
  if (!day.employed) return { code: "", label: "Not employed", tone: "none" };
  if (day.record) {
    const status = day.record.status;
    const label = status === "leave" && day.leaveType ? `${LEAVE_TYPE_LABELS[day.leaveType as LeaveType]}${day.halfDayLeave ? " (half day)" : ""}` : ATTENDANCE_STATUS_LABELS[status];
    return { code: CODES[status], label, tone: status };
  }
  if (day.kind === "holiday") return { code: CODES.holiday, label: `Holiday — ${day.holidayName}`, tone: "holiday" };
  if (day.kind === "weekly_off") return { code: CODES.weekly_off, label: "Weekly off", tone: "weekly_off" };
  if (day.future) return { code: "", label: "Upcoming", tone: "upcoming" };
  return { code: "A", label: "Absent (not marked)", tone: "unmarked" };
}

/** Month grid for one employee. Managers can click a day to open that day's register. */
export function AttendanceCalendar({ days, registerHref }: { days: CalendarDay[]; registerHref?: (dayKey: string) => string }) {
  const leading = days[0]?.weekday ?? 0;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-7 gap-1 sm:gap-2" role="grid" aria-label="Attendance calendar">
        {WEEKDAY_LABELS.map((d) => (
          <div key={d} className="text-muted-foreground text-center text-[11px] font-medium uppercase" role="columnheader">
            <span className="sm:hidden">{d.slice(0, 1)}</span>
            <span className="hidden sm:inline">{d.slice(0, 3)}</span>
          </div>
        ))}
        {Array.from({ length: leading }).map((_, i) => (
          <div key={`pad-${i}`} aria-hidden="true" />
        ))}
        {days.map((day) => {
          const state = cellState(day);
          const tone =
            state.tone === "unmarked"
              ? "bg-red-50/60 text-red-800 ring-red-200 ring-dashed dark:bg-red-500/10 dark:text-red-300"
              : state.tone === "none" || state.tone === "upcoming"
                ? "text-muted-foreground ring-border/60"
                : CELL[state.tone];
          const times = day.record?.checkInAt
            ? `${formatTime(day.record.checkInAt)}${day.record.checkOutAt ? `–${formatTime(day.record.checkOutAt)}` : ""}`
            : "";
          const title = [state.label, times, day.record?.lateMinutes ? `${day.record.lateMinutes} min late` : ""].filter(Boolean).join(" · ");
          const content = (
            <>
              <span className="text-[11px] font-medium tabular-nums opacity-70">{day.day}</span>
              <span className="text-sm font-semibold sm:text-base">{state.code}</span>
              {day.record?.lateMinutes ? <span className="absolute top-1 right-1 size-1.5 rounded-full bg-amber-500" aria-hidden="true" /> : null}
            </>
          );
          const className = cn(
            "relative flex aspect-square flex-col items-center justify-center rounded-lg ring-1 ring-inset transition-colors sm:aspect-[4/3]",
            tone,
          );
          return registerHref && day.employed && !day.future ? (
            <Link key={day.key} href={registerHref(day.key)} className={cn(className, "hover:ring-primary")} title={title} aria-label={`${day.key}: ${title}`}>
              {content}
            </Link>
          ) : (
            <div key={day.key} className={className} title={title} aria-label={`${day.key}: ${title}`} role="gridcell">
              {content}
            </div>
          );
        })}
      </div>
      <ul className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1.5 text-xs" aria-label="Legend">
        {ATTENDANCE_STATUSES.map((s) => (
          <li key={s} className="flex items-center gap-1.5">
            <span className={cn("flex size-5 items-center justify-center rounded text-[10px] font-semibold ring-1 ring-inset", CELL[s])}>{CODES[s]}</span>
            {ATTENDANCE_STATUS_LABELS[s]}
          </li>
        ))}
        <li className="flex items-center gap-1.5">
          <span className="size-1.5 rounded-full bg-amber-500" aria-hidden="true" /> Late arrival
        </li>
      </ul>
    </div>
  );
}
