import { Schema } from "mongoose";
import { objectIdRef, paiseField, trimmedString } from "./_shared";
import { defineModel, type LeanDoc } from "./model";

export const salaryComponentSchema = new Schema(
  {
    name: trimmedString(80, true),
    amountPaise: paiseField({ required: true }),
  },
  { _id: false },
);

/**
 * A version of an employee's monthly salary, effective from a date. The
 * structure in force for a payroll month is the latest one whose
 * `effectiveFrom` is on or before the last day of that month.
 */
const salaryStructureSchema = new Schema(
  {
    employee: objectIdRef("Employee", true),
    effectiveFrom: { type: Date, required: true },
    basicPaise: paiseField({ required: true }),
    /** Fixed monthly allowances (HRA, conveyance, …). */
    allowances: { type: [salaryComponentSchema], default: [] },
    /** Fixed monthly deductions (PF, ESI, professional tax, …). */
    deductions: { type: [salaryComponentSchema], default: [] },
    notes: trimmedString(500),
    createdBy: objectIdRef("User", true),
  },
  { timestamps: true },
);

salaryStructureSchema.index({ employee: 1, effectiveFrom: -1 }, { unique: true });

export type SalaryStructureDoc = LeanDoc<typeof salaryStructureSchema>;
export const SalaryStructureModel = defineModel("SalaryStructure", salaryStructureSchema);
