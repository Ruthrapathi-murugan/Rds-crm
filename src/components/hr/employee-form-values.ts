import type { EmploymentStatus } from "@/lib/constants";
import { WORKING_EMPLOYMENT_STATUSES } from "@/lib/constants";
import { dateInputOrEmpty } from "@/lib/utils/date";
import { paiseToInput } from "@/lib/utils/money";
import type { EmployeeFormInput } from "@/lib/validations/employee";
import type { EmployeeDetail } from "@/services/hr/employee.service";

export const EMPTY_EMPLOYEE: EmployeeFormInput = {
  fullName: "",
  mobile: "",
  email: "",
  address: "",
  city: "",
  state: "",
  pincode: "",
  dateOfBirth: "",
  pan: "",
  photo: "",
  designation: "",
  department: "",
  employmentType: "full_time",
  joiningDate: "",
  status: "active",
  user: "",
  bankDetails: { accountHolderName: "", bankName: "", accountNumber: "", ifsc: "", branch: "", upiId: "" },
  emergencyContact: { name: "", relationship: "", phone: "" },
  salary: { basic: "", allowances: [], deductions: [], effectiveFrom: "" },
  notes: "",
};

/** Form values for editing an employee (salary from the structure in force, effective date left for the user). */
export function employeeFormValues(e: EmployeeDetail): EmployeeFormInput {
  const working = (WORKING_EMPLOYMENT_STATUSES as readonly string[]).includes(e.status);
  const salary = e.salary?.current;
  return {
    fullName: e.fullName,
    mobile: e.mobile,
    email: e.email,
    address: e.address,
    city: e.city,
    state: e.state,
    pincode: e.pincode,
    dateOfBirth: dateInputOrEmpty(e.dateOfBirth),
    pan: e.pan,
    photo: e.photo?.id ?? "",
    designation: e.designation,
    department: e.department,
    employmentType: e.employmentType,
    joiningDate: dateInputOrEmpty(e.joiningDate),
    status: (working ? e.status : "active") as Extract<EmploymentStatus, "active" | "probation" | "on_notice">,
    user: e.userId ?? "",
    bankDetails: { ...e.bankDetails },
    emergencyContact: { ...e.emergencyContact },
    salary: {
      basic: salary ? paiseToInput(salary.basicPaise) : "",
      allowances: (salary?.allowances ?? []).map((a) => ({ name: a.name, amount: paiseToInput(a.amountPaise) })),
      deductions: (salary?.deductions ?? []).map((a) => ({ name: a.name, amount: paiseToInput(a.amountPaise) })),
      effectiveFrom: "",
    },
    notes: e.notes,
  };
}
