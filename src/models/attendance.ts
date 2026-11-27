import { Schema } from "mongoose";
import { ATTENDANCE_SOURCES, ATTENDANCE_STATUSES } from "@/lib/constants";
import { objectIdRef, trimmedString } from "./_shared";
import { defineModel, type LeanDoc } from "./model";

const minutesField = { type: Number, default: 0, min: 0, validate: { validator: Number.isSafeInteger, message: "Minutes must be whole" } };

/** Before-image of a record changed by an admin correction. */
const correctionSchema = new Schema(
  {
    at: { type: Date, required: true },
    by: objectIdRef("User", true),
    byName: trimmedString(120),
    reason: trimmedString(500, true),
    previous: { type: Schema.Types.Mixed },
  },
  { _id: false },
);

/**
 * One record per employee per IST calendar day (`date` = start of that day).
 * Working days with no record are treated as absent once the day has passed.
 * Late, early-departure and overtime minutes are computed on the server from
 * the HR settings whenever check-in/out times change.
 */
const attendanceSchema = new Schema(
  {
    employee: objectIdRef("Employee", true),
    date: { type: Date, required: true },
    status: { type: String, enum: ATTENDANCE_STATUSES, required: true },
    checkInAt: { type: Date },
    checkOutAt: { type: Date },
    workedMinutes: minutesField,
    lateMinutes: minutesField,
    earlyLeaveMinutes: minutesField,
    overtimeMinutes: minutesField,
    source: { type: String, enum: ATTENDANCE_SOURCES, required: true, default: "admin" },
    leaveRequest: objectIdRef("LeaveRequest"),
    notes: trimmedString(500),
    corrections: { type: [correctionSchema], default: [] },
    updatedBy: objectIdRef("User"),
  },
  { timestamps: true },
);

attendanceSchema.index({ employee: 1, date: 1 }, { unique: true });
attendanceSchema.index({ date: 1, status: 1 });
attendanceSchema.index({ leaveRequest: 1 });

export type AttendanceDoc = LeanDoc<typeof attendanceSchema>;
export const AttendanceModel = defineModel("Attendance", attendanceSchema);
