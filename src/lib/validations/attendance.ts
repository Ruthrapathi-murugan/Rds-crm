import { z } from "zod";
import { ATTENDANCE_STATUSES } from "@/lib/constants";
import { objectId, optionalText } from "./common";

/** IST calendar day as typed in a date input. */
export const dayKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date");
/** 24-hour wall-clock time, "09:30". Empty → none. */
const optionalTime = z
  .union([z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:mm"), z.literal("")])
  .optional()
  .transform((v) => v || null);

export const punchSchema = z.object({ action: z.enum(["check_in", "check_out"]) });

/** Admin entry or correction of one employee's day. A reason is required when changing an existing record. */
export const markAttendanceSchema = z
  .object({
    employee: objectId,
    date: dayKey,
    status: z.enum(ATTENDANCE_STATUSES),
    checkIn: optionalTime,
    checkOut: optionalTime,
    notes: optionalText(500),
    reason: optionalText(500),
  })
  .refine((v) => !v.checkOut || v.checkIn, { path: ["checkIn"], message: "Enter the check-in time too" })
  .refine((v) => !v.checkIn || !v.checkOut || v.checkOut > v.checkIn, {
    path: ["checkOut"],
    message: "Check-out must be after check-in",
  });
export type MarkAttendanceInput = z.input<typeof markAttendanceSchema>;
export type MarkAttendanceData = z.output<typeof markAttendanceSchema>;

/** Marks every listed employee who has no record yet for the day. Existing records are never overwritten. */
export const bulkAttendanceSchema = z.object({
  date: dayKey,
  status: z.enum(["present", "absent", "holiday", "weekly_off"]),
  employees: z.array(objectId).min(1, "Choose at least one employee").max(500),
});
export type BulkAttendanceData = z.output<typeof bulkAttendanceSchema>;
