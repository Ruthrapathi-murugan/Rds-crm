import { Schema } from "mongoose";
import { LEAVE_STATUSES, LEAVE_TYPES } from "@/lib/constants";
import { objectIdRef, trimmedString } from "./_shared";
import { defineModel, type LeanDoc } from "./model";

/**
 * A leave application. `days` counts working days only (weekly offs and
 * holidays excluded), in steps of 0.5 for half-day leave. Approval writes
 * "leave" attendance records for each working day in the range.
 */
const leaveRequestSchema = new Schema(
  {
    employee: objectIdRef("Employee", true),
    type: { type: String, enum: LEAVE_TYPES, required: true },
    fromDate: { type: Date, required: true },
    toDate: { type: Date, required: true },
    halfDay: { type: Boolean, default: false },
    days: {
      type: Number,
      required: true,
      min: 0.5,
      validate: { validator: (v: number) => Number.isInteger(v * 2), message: "Days must be in steps of 0.5" },
    },
    reason: trimmedString(1000, true),
    status: { type: String, enum: LEAVE_STATUSES, required: true, default: "pending" },
    reviewedBy: objectIdRef("User"),
    reviewedAt: { type: Date },
    reviewNote: trimmedString(500),
    cancelledAt: { type: Date },
    createdBy: objectIdRef("User", true),
  },
  { timestamps: true },
);

leaveRequestSchema.index({ employee: 1, status: 1, fromDate: -1 });
leaveRequestSchema.index({ status: 1, fromDate: -1 });

export type LeaveRequestDoc = LeanDoc<typeof leaveRequestSchema>;
export const LeaveRequestModel = defineModel("LeaveRequest", leaveRequestSchema);
