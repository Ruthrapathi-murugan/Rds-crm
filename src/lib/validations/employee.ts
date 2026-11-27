import { z } from "zod";
import { EMPLOYEE_DOCUMENT_TYPES, EMPLOYMENT_TYPES, WORKING_EMPLOYMENT_STATUSES } from "@/lib/constants";
import {
  dateInput,
  moneyInput,
  objectId,
  optionalDateInput,
  optionalEmail,
  optionalObjectId,
  optionalPhone,
  optionalText,
  phone,
  positiveMoneyInput,
  requiredText,
} from "./common";

export const PAN_PATTERN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;

const optionalPattern = (pattern: RegExp, message: string, max: number) =>
  z
    .string()
    .trim()
    .toUpperCase()
    .max(max)
    .refine((v) => v === "" || pattern.test(v), message)
    .optional()
    .transform((v) => v ?? "");

export const salaryComponentInput = z.object({
  name: requiredText("Name", 80),
  amount: positiveMoneyInput,
});
export type SalaryComponentInput = z.input<typeof salaryComponentInput>;

/**
 * Salary section of the employee form. Applied only for users with
 * `payroll:manage`; a new SalaryStructure version is saved when it changes.
 */
export const salaryInput = z.object({
  basic: moneyInput,
  allowances: z.array(salaryComponentInput).max(20).default([]),
  deductions: z.array(salaryComponentInput).max(20).default([]),
  /** Defaults to the joining date (new employee) or today (revision). */
  effectiveFrom: optionalDateInput,
});

export const employeeFormSchema = z.object({
  fullName: requiredText("Full name", 120),
  mobile: phone,
  email: optionalEmail,
  address: optionalText(500),
  city: optionalText(100),
  state: optionalText(100),
  pincode: optionalText(10),
  dateOfBirth: optionalDateInput,
  pan: optionalPattern(PAN_PATTERN, "Enter a valid 10-character PAN", 10),
  photo: optionalObjectId,
  designation: requiredText("Designation", 120),
  department: requiredText("Department", 120),
  employmentType: z.enum(EMPLOYMENT_TYPES),
  joiningDate: dateInput,
  status: z.enum(WORKING_EMPLOYMENT_STATUSES),
  user: optionalObjectId,
  bankDetails: z
    .object({
      accountHolderName: optionalText(120),
      bankName: optionalText(120),
      accountNumber: z
        .string()
        .trim()
        .max(40)
        .refine((v) => v === "" || /^[0-9A-Za-z-]{6,40}$/.test(v), "Enter a valid account number")
        .optional()
        .transform((v) => v ?? ""),
      ifsc: optionalPattern(IFSC_PATTERN, "Enter a valid 11-character IFSC", 11),
      branch: optionalText(120),
      upiId: optionalText(100),
    })
    .default({ accountHolderName: "", bankName: "", accountNumber: "", ifsc: "", branch: "", upiId: "" }),
  emergencyContact: z
    .object({
      name: optionalText(120),
      relationship: optionalText(60),
      phone: optionalPhone,
    })
    .default({ name: "", relationship: "", phone: "" }),
  salary: salaryInput.optional(),
  notes: optionalText(2000),
});
export type EmployeeFormInput = z.input<typeof employeeFormSchema>;
export type EmployeeFormData = z.output<typeof employeeFormSchema>;

export const employeeStatusSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("deactivate"),
    status: z.enum(["resigned", "terminated"]),
    exitDate: dateInput,
    reason: requiredText("Reason", 500),
  }),
  z.object({ action: z.literal("reactivate") }),
]);
export type EmployeeStatusInput = z.input<typeof employeeStatusSchema>;

export const employeeDocumentSchema = z.object({
  type: z.enum(EMPLOYEE_DOCUMENT_TYPES),
  name: requiredText("Document name", 200),
  file: objectId,
});
export type EmployeeDocumentInput = z.input<typeof employeeDocumentSchema>;
