"use client";

import { Clock, LogIn, LogOut, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { EnumBadge, StatusBadge } from "@/components/common/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ATTENDANCE_STATUS_LABELS } from "@/lib/constants";
import { api, toastError } from "@/lib/client/api";
import { ATTENDANCE_STATUS_TONES } from "@/lib/status-tones";
import { formatDate, formatTime } from "@/lib/utils/date";
import type { TodayAttendance } from "@/services/hr/attendance.service";

function duration(minutes: number) {
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

/** Today's attendance for the signed-in employee, with check-in / check-out. */
export function CheckInCard({ today }: { today: TodayAttendance }) {
  const router = useRouter();
  const [pending, setPending] = useState<"check_in" | "check_out" | null>(null);
  const record = today.record;

  async function punch(action: "check_in" | "check_out") {
    setPending(action);
    try {
      const result = await api<{ lateMinutes?: number; workedMinutes?: number }>("/api/hr/attendance/punch", { body: { action } });
      if (action === "check_in") {
        toast.success(result.lateMinutes ? `Checked in — ${result.lateMinutes} min late` : "Checked in. Have a good day!");
      } else {
        toast.success(`Checked out after ${duration(result.workedMinutes ?? 0)}`);
      }
      router.refresh();
    } catch (error) {
      toastError(error);
    } finally {
      setPending(null);
    }
  }

  if (!today.employee) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>My attendance</CardTitle>
          <CardDescription>Your login is not linked to an employee record yet. Ask HR to link it to check in.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const dayNote =
    today.dayKind === "holiday" ? `Holiday — ${today.holidayName}` : today.dayKind === "weekly_off" ? "Weekly off" : `Shift ${today.workdayStart}–${today.workdayEnd}`;

  return (
    <Card className="relative overflow-hidden">
      <div aria-hidden="true" className="bg-brand pointer-events-none absolute -top-16 -right-16 size-40 rounded-full opacity-10 blur-2xl" />
      <CardHeader className="relative flex flex-row flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1.5">
          <CardTitle>Today · {formatDate(today.todayKey)}</CardTitle>
          <CardDescription>
            {today.employee.fullName} ({today.employee.employeeCode}) · {dayNote}
          </CardDescription>
        </div>
        {record ? (
          <EnumBadge value={record.status} labels={ATTENDANCE_STATUS_LABELS} tones={ATTENDANCE_STATUS_TONES} />
        ) : (
          <StatusBadge tone="muted">Not checked in</StatusBadge>
        )}
      </CardHeader>
      <CardContent className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <dl className="grid grid-cols-3 gap-4 text-sm">
          <div>
            <dt className="text-muted-foreground text-xs">Check-in</dt>
            <dd className="font-semibold tabular-nums">{record?.checkInAt ? formatTime(record.checkInAt) : "—"}</dd>
            {record && record.lateMinutes > 0 && <dd className="text-xs text-amber-700 dark:text-amber-400">{record.lateMinutes} min late</dd>}
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">Check-out</dt>
            <dd className="font-semibold tabular-nums">{record?.checkOutAt ? formatTime(record.checkOutAt) : "—"}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">Worked</dt>
            <dd className="font-semibold tabular-nums">{record?.checkOutAt ? duration(record.workedMinutes) : "—"}</dd>
            {record && record.overtimeMinutes > 0 && <dd className="text-xs text-emerald-700 dark:text-emerald-400">{duration(record.overtimeMinutes)} overtime</dd>}
          </div>
        </dl>
        {today.canPunch ? (
          record?.status === "leave" ? (
            <p className="text-muted-foreground text-sm">You are on approved leave today.</p>
          ) : !record?.checkInAt ? (
            <Button size="lg" onClick={() => punch("check_in")} disabled={pending !== null}>
              {pending === "check_in" ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <LogIn className="size-4" aria-hidden="true" />}
              Check in
            </Button>
          ) : !record.checkOutAt ? (
            <Button size="lg" variant="outline" onClick={() => punch("check_out")} disabled={pending !== null}>
              {pending === "check_out" ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <LogOut className="size-4" aria-hidden="true" />}
              Check out
            </Button>
          ) : (
            <p className="text-muted-foreground flex items-center gap-2 text-sm">
              <Clock className="size-4" aria-hidden="true" /> Done for today
            </p>
          )
        ) : (
          <p className="text-muted-foreground text-sm">
            {today.allowSelfCheckIn ? "Your employee record is not active." : "Self check-in is turned off — HR marks attendance."}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
