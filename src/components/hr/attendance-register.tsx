"use client";

import { CheckCheck, PencilLine } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { EnumBadge, StatusBadge } from "@/components/common/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ATTENDANCE_STATUS_LABELS, type AttendanceStatus } from "@/lib/constants";
import { api } from "@/lib/client/api";
import { ATTENDANCE_STATUS_TONES } from "@/lib/status-tones";
import { formatTime } from "@/lib/utils/date";
import type { RegisterRow } from "@/services/hr/attendance.service";
import { AttendanceMarkDialog } from "./attendance-mark-dialog";

/** "HH:mm" in IST from an ISO instant, for prefilling the correction form. */
function hhmm(iso: string | null) {
  if (!iso) return "";
  const shifted = new Date(new Date(iso).getTime() + 330 * 60_000);
  return `${String(shifted.getUTCHours()).padStart(2, "0")}:${String(shifted.getUTCMinutes()).padStart(2, "0")}`;
}

export function AttendanceRegister({
  dayKey,
  rows,
  dayKind,
  editable,
}: {
  dayKey: string;
  rows: RegisterRow[];
  dayKind: "working" | "weekly_off" | "holiday";
  /** False for future dates. */
  editable: boolean;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<RegisterRow | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const unmarked = rows.filter((r) => !r.record);
  const bulkStatus: AttendanceStatus = dayKind === "holiday" ? "holiday" : dayKind === "weekly_off" ? "weekly_off" : "present";

  const initial = useMemo(
    () =>
      selected?.record
        ? {
            status: (selected.record.status === "leave" ? "present" : selected.record.status) as Exclude<AttendanceStatus, "leave">,
            checkIn: hhmm(selected.record.checkInAt),
            checkOut: hhmm(selected.record.checkOutAt),
            notes: selected.record.notes,
          }
        : { status: bulkStatus as Exclude<AttendanceStatus, "leave">, checkIn: "", checkOut: "", notes: "" },
    [selected, bulkStatus],
  );

  return (
    <div className="flex flex-col gap-3">
      {editable && unmarked.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed px-4 py-3 text-sm">
          <span className="text-muted-foreground">
            {unmarked.length} of {rows.length} not marked yet.
          </span>
          <Button size="sm" onClick={() => setBulkOpen(true)}>
            <CheckCheck className="size-4" aria-hidden="true" /> Mark {unmarked.length} as {ATTENDANCE_STATUS_LABELS[bulkStatus].toLowerCase()}
          </Button>
        </div>
      )}
      <div className="overflow-x-auto rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              <TableHead>Employee</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="hidden sm:table-cell">In</TableHead>
              <TableHead className="hidden sm:table-cell">Out</TableHead>
              <TableHead className="hidden md:table-cell">Late / OT</TableHead>
              <TableHead className="w-10">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => {
              const r = row.record;
              return (
                <TableRow key={row.employeeId}>
                  <TableCell>
                    <span className="flex flex-col">
                      <span className="font-medium">{row.fullName}</span>
                      <span className="text-muted-foreground text-xs">
                        {row.employeeCode} · {row.designation}
                      </span>
                    </span>
                  </TableCell>
                  <TableCell>
                    {r ? (
                      <span className="flex flex-wrap items-center gap-1.5">
                        <EnumBadge value={r.status} labels={ATTENDANCE_STATUS_LABELS} tones={ATTENDANCE_STATUS_TONES} />
                        {r.corrections.length > 0 && <StatusBadge tone="muted">Corrected</StatusBadge>}
                      </span>
                    ) : (
                      <StatusBadge tone="muted">Not marked</StatusBadge>
                    )}
                  </TableCell>
                  <TableCell className="hidden tabular-nums sm:table-cell">{r?.checkInAt ? formatTime(r.checkInAt) : "—"}</TableCell>
                  <TableCell className="hidden tabular-nums sm:table-cell">{r?.checkOutAt ? formatTime(r.checkOutAt) : "—"}</TableCell>
                  <TableCell className="text-muted-foreground hidden text-xs md:table-cell">
                    {r && (r.lateMinutes || r.overtimeMinutes)
                      ? [r.lateMinutes ? `${r.lateMinutes} min late` : "", r.overtimeMinutes ? `${r.overtimeMinutes} min OT` : ""].filter(Boolean).join(" · ")
                      : "—"}
                  </TableCell>
                  <TableCell>
                    {editable && r?.source !== "leave" && (
                      <Button variant="ghost" size="icon-sm" aria-label={`${r ? "Correct" : "Mark"} attendance for ${row.fullName}`} onClick={() => setSelected(row)}>
                        <PencilLine className="size-4" />
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      {selected && (
        <AttendanceMarkDialog
          open={Boolean(selected)}
          onOpenChange={(open) => !open && setSelected(null)}
          employee={{ id: selected.employeeId, name: selected.fullName }}
          date={dayKey}
          initial={initial}
          isCorrection={Boolean(selected.record)}
        />
      )}

      <ConfirmDialog
        open={bulkOpen}
        onOpenChange={setBulkOpen}
        title={`Mark ${unmarked.length} employee(s) as ${ATTENDANCE_STATUS_LABELS[bulkStatus].toLowerCase()}?`}
        description="Only employees without a record for this day are marked. Existing records are not changed."
        confirmLabel="Mark attendance"
        onConfirm={async () => {
          const result = await api<{ created: number }>("/api/hr/attendance/bulk", {
            body: { date: dayKey, status: bulkStatus, employees: unmarked.map((r) => r.employeeId) },
          });
          toast.success(`Marked ${result.created} employee(s)`);
          router.refresh();
        }}
      />
    </div>
  );
}
