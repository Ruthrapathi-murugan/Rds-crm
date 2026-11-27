import { Schema } from "mongoose";
import { EMPLOYEE_DOCUMENT_TYPES, EMPLOYMENT_STATUSES, EMPLOYMENT_TYPES } from "@/lib/constants";
import { objectIdRef, trimmedString } from "./_shared";
import { defineModel, type LeanDoc } from "./model";

const bankDetailsSchema = new Schema(
  {
    accountHolderName: trimmedString(120),
    bankName: trimmedString(120),
    accountNumber: trimmedString(40),
    ifsc: { ...trimmedString(11), uppercase: true },
    branch: trimmedString(120),
    upiId: trimmedString(100),
  },
  { _id: false },
);

const emergencyContactSchema = new Schema(
  {
    name: trimmedString(120),
    relationship: trimmedString(60),
    phone: trimmedString(30),
  },
  { _id: false },
);

const employeeDocumentSchema = new Schema(
  {
    type: { type: String, enum: EMPLOYEE_DOCUMENT_TYPES, required: true },
    name: trimmedString(200, true),
    file: objectIdRef("StoredFile", true),
    uploadedBy: objectIdRef("User", true),
    uploadedAt: { type: Date, required: true },
  },
  { _id: true },
);

/**
 * A member of staff. Salary figures are NOT stored here: they live in
 * versioned SalaryStructure documents so revisions keep their history.
 * `user` links the employee to a CRM login for self-service.
 */
const employeeSchema = new Schema(
  {
    employeeCode: { type: String, required: true, unique: true },
    user: objectIdRef("User"),
    fullName: trimmedString(120, true),
    mobile: trimmedString(30, true),
    email: { ...trimmedString(200), lowercase: true },
    address: trimmedString(500),
    city: trimmedString(100),
    state: trimmedString(100),
    pincode: trimmedString(10),
    dateOfBirth: { type: Date },
    pan: { ...trimmedString(10), uppercase: true },
    photo: objectIdRef("StoredFile"),
    designation: trimmedString(120, true),
    department: trimmedString(120, true),
    employmentType: { type: String, enum: EMPLOYMENT_TYPES, required: true, default: "full_time" },
    joiningDate: { type: Date, required: true },
    /** Last working day once the employee leaves. */
    exitDate: { type: Date },
    status: { type: String, enum: EMPLOYMENT_STATUSES, required: true, default: "active" },
    /** False once deactivated (resigned/terminated); kept for history and payroll records. */
    isActive: { type: Boolean, default: true },
    bankDetails: { type: bankDetailsSchema, default: {} },
    emergencyContact: { type: emergencyContactSchema, default: {} },
    documents: { type: [employeeDocumentSchema], default: [] },
    notes: trimmedString(2000),
    createdBy: objectIdRef("User", true),
  },
  { timestamps: true },
);

// One employee record per CRM login.
employeeSchema.index({ user: 1 }, { unique: true, partialFilterExpression: { user: { $type: "objectId" } } });
employeeSchema.index({ isActive: 1, status: 1, fullName: 1 });
employeeSchema.index({ department: 1 });
employeeSchema.index({ mobile: 1 });

export type EmployeeDoc = LeanDoc<typeof employeeSchema>;
export const EmployeeModel = defineModel("Employee", employeeSchema);
