import { z } from "zod";
import { LEAVE_TYPES } from "@/lib/constants";
import { optionalObjectId, optionalText, requiredText } from "./common";

const dayKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date");

export const leaveApplySchema = z
  .object({
    /** Approvers may apply on behalf of an employee; everyone else applies for themselves. */
    employee: optionalObjectId,
    type: z.enum(LEAVE_TYPES, { error: "Choose a leave type" }),
    fromDate: dayKey,
    toDate: dayKey,
    halfDay: z.boolean().default(false),
    reason: requiredText("Reason", 1000),
  })
  .refine((v) => v.toDate >= v.fromDate, { path: ["toDate"], message: "The end date must be on or after the start date" })
  .refine((v) => !v.halfDay || v.fromDate === v.toDate, { path: ["halfDay"], message: "A half day must be a single date" });
export type LeaveApplyInput = z.input<typeof leaveApplySchema>;
export type LeaveApplyData = z.output<typeof leaveApplySchema>;

export const leaveReviewSchema = z
  .object({
    decision: z.enum(["approve", "reject"]),
    note: optionalText(500),
  })
  .refine((v) => v.decision === "approve" || v.note, { path: ["note"], message: "Give a reason for rejecting" });
export type LeaveReviewInput = z.input<typeof leaveReviewSchema>;
