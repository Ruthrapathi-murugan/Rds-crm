/**
 * Domain enumerations shared by Mongoose models, Zod schemas and the UI.
 * Stored values are stable snake_case keys; labels are for display only.
 */

function labels<const T extends readonly string[]>(
  _values: T,
  map: { [K in T[number]]: string },
) {
  return map;
}

export function labelOf<T extends string>(map: Record<T, string>, value: T | null | undefined) {
  return value ? (map[value] ?? value) : "—";
}

export function optionsOf<T extends string>(values: readonly T[], map: Record<T, string>) {
  return values.map((value) => ({ value, label: map[value] }));
}

// ── Users ────────────────────────────────────────────────────────────────
export const ROLES = ["super_admin", "admin", "manager", "accountant", "hr_manager", "staff"] as const;
export type Role = (typeof ROLES)[number];
export const ROLE_LABELS = labels(ROLES, {
  super_admin: "Super Admin",
  admin: "Admin",
  manager: "Manager",
  accountant: "Accountant",
  hr_manager: "HR Manager",
  staff: "Staff",
});

// ── Leads ────────────────────────────────────────────────────────────────
export const LEAD_SOURCES = [
  "website",
  "whatsapp",
  "phone_call",
  "instagram",
  "facebook",
  "google_business_profile",
  "referral",
  "walk_in",
  "other",
] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];
export const LEAD_SOURCE_LABELS = labels(LEAD_SOURCES, {
  website: "Website",
  whatsapp: "WhatsApp",
  phone_call: "Phone call",
  instagram: "Instagram",
  facebook: "Facebook",
  google_business_profile: "Google Business Profile",
  referral: "Referral",
  walk_in: "Walk-in",
  other: "Other",
});

export const LEAD_STATUSES = [
  "new",
  "contacted",
  "qualified",
  "follow_up",
  "quotation_sent",
  "won",
  "lost",
] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];
export const LEAD_STATUS_LABELS = labels(LEAD_STATUSES, {
  new: "New",
  contacted: "Contacted",
  qualified: "Qualified",
  follow_up: "Follow-up",
  quotation_sent: "Quotation Sent",
  won: "Won",
  lost: "Lost",
});
/** Statuses that still need attention from the team. */
export const OPEN_LEAD_STATUSES = [
  "new",
  "contacted",
  "qualified",
  "follow_up",
  "quotation_sent",
] as const satisfies readonly LeadStatus[];

export const COMMUNICATION_TYPES = ["call", "whatsapp", "email", "meeting", "note"] as const;
export type CommunicationType = (typeof COMMUNICATION_TYPES)[number];
export const COMMUNICATION_TYPE_LABELS = labels(COMMUNICATION_TYPES, {
  call: "Phone call",
  whatsapp: "WhatsApp",
  email: "Email",
  meeting: "Meeting",
  note: "Note",
});

// ── Customers ────────────────────────────────────────────────────────────
export const CUSTOMER_TYPES = [
  "hotel",
  "retail_shop",
  "startup",
  "small_business",
  "corporate",
  "individual",
  "other",
] as const;
export type CustomerType = (typeof CUSTOMER_TYPES)[number];
export const CUSTOMER_TYPE_LABELS = labels(CUSTOMER_TYPES, {
  hotel: "Hotel",
  retail_shop: "Retail Shop",
  startup: "Startup",
  small_business: "Small Business",
  corporate: "Corporate",
  individual: "Individual",
  other: "Other",
});

export const CUSTOMER_STATUSES = ["active", "inactive"] as const;
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number];
export const CUSTOMER_STATUS_LABELS = labels(CUSTOMER_STATUSES, {
  active: "Active",
  inactive: "Inactive",
});

// ── Services ─────────────────────────────────────────────────────────────
export const SERVICE_CATEGORIES = ["web_development", "hotel_management", "digital_marketing"] as const;
export type ServiceCategory = (typeof SERVICE_CATEGORIES)[number];
export const SERVICE_CATEGORY_LABELS = labels(SERVICE_CATEGORIES, {
  web_development: "Web Development",
  hotel_management: "Hotel Management Services",
  digital_marketing: "Digital Marketing",
});

export const PRICING_UNITS = ["one_time", "monthly", "quarterly", "yearly"] as const;
export type PricingUnit = (typeof PRICING_UNITS)[number];
export const PRICING_UNIT_LABELS = labels(PRICING_UNITS, {
  one_time: "One-time",
  monthly: "Per month",
  quarterly: "Per quarter",
  yearly: "Per year",
});

// ── Projects & tasks ─────────────────────────────────────────────────────
export const PROJECT_STATUSES = [
  "not_started",
  "in_progress",
  "waiting_for_client",
  "on_hold",
  "completed",
  "cancelled",
] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];
export const PROJECT_STATUS_LABELS = labels(PROJECT_STATUSES, {
  not_started: "Not Started",
  in_progress: "In Progress",
  waiting_for_client: "Waiting for Client",
  on_hold: "On Hold",
  completed: "Completed",
  cancelled: "Cancelled",
});
export const ACTIVE_PROJECT_STATUSES = [
  "not_started",
  "in_progress",
  "waiting_for_client",
  "on_hold",
] as const satisfies readonly ProjectStatus[];

export const PRIORITIES = ["low", "medium", "high", "urgent"] as const;
export type Priority = (typeof PRIORITIES)[number];
export const PRIORITY_LABELS = labels(PRIORITIES, {
  low: "Low",
  medium: "Medium",
  high: "High",
  urgent: "Urgent",
});

export const TASK_STATUSES = ["todo", "in_progress", "completed", "cancelled"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const TASK_STATUS_LABELS = labels(TASK_STATUSES, {
  todo: "To Do",
  in_progress: "In Progress",
  completed: "Completed",
  cancelled: "Cancelled",
});
export const OPEN_TASK_STATUSES = ["todo", "in_progress"] as const satisfies readonly TaskStatus[];

/** Reminder lead times in minutes before the due time. */
export const REMINDER_OPTIONS = [
  { value: 0, label: "No reminder" },
  { value: 15, label: "15 minutes before" },
  { value: 60, label: "1 hour before" },
  { value: 180, label: "3 hours before" },
  { value: 1440, label: "1 day before" },
] as const;
export const REMINDER_MINUTES = REMINDER_OPTIONS.map((o) => o.value);

// ── Quotations, invoices, payments ───────────────────────────────────────
export const QUOTATION_STATUSES = ["draft", "sent", "accepted", "rejected", "expired", "converted"] as const;
export type QuotationStatus = (typeof QUOTATION_STATUSES)[number];
export const QUOTATION_STATUS_LABELS = labels(QUOTATION_STATUSES, {
  draft: "Draft",
  sent: "Sent",
  accepted: "Accepted",
  rejected: "Rejected",
  expired: "Expired",
  converted: "Converted to Invoice",
});

/** Stored invoice statuses. "overdue" is derived at read time from the due date. */
export const INVOICE_STATUSES = ["draft", "sent", "partially_paid", "paid", "overdue", "cancelled"] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
export const STORED_INVOICE_STATUSES = [
  "draft",
  "sent",
  "partially_paid",
  "paid",
  "cancelled",
] as const satisfies readonly InvoiceStatus[];
export type StoredInvoiceStatus = (typeof STORED_INVOICE_STATUSES)[number];
export const INVOICE_STATUS_LABELS = labels(INVOICE_STATUSES, {
  draft: "Draft",
  sent: "Sent",
  partially_paid: "Partially Paid",
  paid: "Paid",
  overdue: "Overdue",
  cancelled: "Cancelled",
});
/** Issued invoices that still expect money. */
export const RECEIVABLE_INVOICE_STATUSES = ["sent", "partially_paid"] as const satisfies readonly StoredInvoiceStatus[];

export const TAX_MODES = ["none", "intra_state", "inter_state"] as const;
export type TaxMode = (typeof TAX_MODES)[number];
export const TAX_MODE_LABELS = labels(TAX_MODES, {
  none: "No GST",
  intra_state: "GST — within state (CGST + SGST)",
  inter_state: "GST — other state (IGST)",
});

export const PAYMENT_METHODS = ["bank_transfer", "upi", "cash", "card", "payment_gateway", "other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const PAYMENT_METHOD_LABELS = labels(PAYMENT_METHODS, {
  bank_transfer: "Bank Transfer",
  upi: "UPI",
  cash: "Cash",
  card: "Card",
  payment_gateway: "Payment Gateway",
  other: "Other",
});

export const PAYMENT_STATUSES = ["recorded", "voided"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
export const PAYMENT_STATUS_LABELS = labels(PAYMENT_STATUSES, {
  recorded: "Recorded",
  voided: "Voided",
});

// ── Activity ─────────────────────────────────────────────────────────────
export const ENTITY_TYPES = [
  "user",
  "lead",
  "customer",
  "service",
  "project",
  "task",
  "quotation",
  "invoice",
  "payment",
  "settings",
  "auth",
  "employee",
  "attendance",
  "leave",
  "payroll",
  "salary_advance",
  "income",
  "expense",
  "funding",
  "loan",
  "financial_account",
  "bank_transaction",
  "journal",
  "accounts_settings",
] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];

// ── India ────────────────────────────────────────────────────────────────
/** States and union territories with their GST state codes. */
export const INDIAN_STATES = [
  { code: "01", name: "Jammu and Kashmir" },
  { code: "02", name: "Himachal Pradesh" },
  { code: "03", name: "Punjab" },
  { code: "04", name: "Chandigarh" },
  { code: "05", name: "Uttarakhand" },
  { code: "06", name: "Haryana" },
  { code: "07", name: "Delhi" },
  { code: "08", name: "Rajasthan" },
  { code: "09", name: "Uttar Pradesh" },
  { code: "10", name: "Bihar" },
  { code: "11", name: "Sikkim" },
  { code: "12", name: "Arunachal Pradesh" },
  { code: "13", name: "Nagaland" },
  { code: "14", name: "Manipur" },
  { code: "15", name: "Mizoram" },
  { code: "16", name: "Tripura" },
  { code: "17", name: "Meghalaya" },
  { code: "18", name: "Assam" },
  { code: "19", name: "West Bengal" },
  { code: "20", name: "Jharkhand" },
  { code: "21", name: "Odisha" },
  { code: "22", name: "Chhattisgarh" },
  { code: "23", name: "Madhya Pradesh" },
  { code: "24", name: "Gujarat" },
  { code: "26", name: "Dadra and Nagar Haveli and Daman and Diu" },
  { code: "27", name: "Maharashtra" },
  { code: "29", name: "Karnataka" },
  { code: "30", name: "Goa" },
  { code: "31", name: "Lakshadweep" },
  { code: "32", name: "Kerala" },
  { code: "33", name: "Tamil Nadu" },
  { code: "34", name: "Puducherry" },
  { code: "35", name: "Andaman and Nicobar Islands" },
  { code: "36", name: "Telangana" },
  { code: "37", name: "Andhra Pradesh" },
  { code: "38", name: "Ladakh" },
] as const;
export const INDIAN_STATE_NAMES = INDIAN_STATES.map((s) => s.name);

export function stateCodeOf(stateName: string | null | undefined): string | undefined {
  if (!stateName) return undefined;
  const needle = stateName.trim().toLowerCase();
  return INDIAN_STATES.find((s) => s.name.toLowerCase() === needle)?.code;
}

export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
/** Mobile or landline: optional +, then 7–15 digits with optional spaces or dashes. */
export const PHONE_PATTERN = /^\+?\d(?:[\s-]?\d){6,14}$/;

// ═════════════════════════════════════════════════════════════════════════
// Accounts & HR Management
// ═════════════════════════════════════════════════════════════════════════

// ── Employees ────────────────────────────────────────────────────────────
export const EMPLOYMENT_STATUSES = ["active", "probation", "on_notice", "resigned", "terminated"] as const;
export type EmploymentStatus = (typeof EMPLOYMENT_STATUSES)[number];
export const EMPLOYMENT_STATUS_LABELS = labels(EMPLOYMENT_STATUSES, {
  active: "Active",
  probation: "On Probation",
  on_notice: "On Notice",
  resigned: "Resigned",
  terminated: "Terminated",
});
/** Employees in these statuses are on the payroll and can mark attendance. */
export const WORKING_EMPLOYMENT_STATUSES = ["active", "probation", "on_notice"] as const satisfies readonly EmploymentStatus[];

export const EMPLOYMENT_TYPES = ["full_time", "part_time", "contract", "intern"] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];
export const EMPLOYMENT_TYPE_LABELS = labels(EMPLOYMENT_TYPES, {
  full_time: "Full-time",
  part_time: "Part-time",
  contract: "Contract",
  intern: "Intern",
});

export const EMPLOYEE_DOCUMENT_TYPES = [
  "id_proof",
  "address_proof",
  "pan_card",
  "education",
  "offer_letter",
  "experience_letter",
  "bank_proof",
  "other",
] as const;
export type EmployeeDocumentType = (typeof EMPLOYEE_DOCUMENT_TYPES)[number];
export const EMPLOYEE_DOCUMENT_TYPE_LABELS = labels(EMPLOYEE_DOCUMENT_TYPES, {
  id_proof: "ID proof (Aadhaar / Voter ID)",
  address_proof: "Address proof",
  pan_card: "PAN card",
  education: "Education certificate",
  offer_letter: "Offer / appointment letter",
  experience_letter: "Experience / relieving letter",
  bank_proof: "Bank proof (passbook / cheque)",
  other: "Other",
});

// ── Attendance ───────────────────────────────────────────────────────────
export const ATTENDANCE_STATUSES = ["present", "absent", "half_day", "leave", "holiday", "weekly_off"] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];
export const ATTENDANCE_STATUS_LABELS = labels(ATTENDANCE_STATUSES, {
  present: "Present",
  absent: "Absent",
  half_day: "Half Day",
  leave: "On Leave",
  holiday: "Holiday",
  weekly_off: "Weekly Off",
});

/** Who created an attendance record: the employee's own check-in, an admin entry, or an approved leave. */
export const ATTENDANCE_SOURCES = ["self", "admin", "leave"] as const;
export type AttendanceSource = (typeof ATTENDANCE_SOURCES)[number];

/** Index = JavaScript day of week (0 = Sunday). */
export const WEEKDAY_LABELS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

// ── Leave ────────────────────────────────────────────────────────────────
export const LEAVE_TYPES = ["casual", "sick", "paid", "unpaid"] as const;
export type LeaveType = (typeof LEAVE_TYPES)[number];
export const LEAVE_TYPE_LABELS = labels(LEAVE_TYPES, {
  casual: "Casual Leave",
  sick: "Sick Leave",
  paid: "Paid Leave",
  unpaid: "Unpaid Leave",
});
/** Leave types with an annual quota. Unpaid leave has none and is deducted from salary. */
export const QUOTA_LEAVE_TYPES = ["casual", "sick", "paid"] as const satisfies readonly LeaveType[];
export type QuotaLeaveType = (typeof QUOTA_LEAVE_TYPES)[number];

export const LEAVE_STATUSES = ["pending", "approved", "rejected", "cancelled"] as const;
export type LeaveStatus = (typeof LEAVE_STATUSES)[number];
export const LEAVE_STATUS_LABELS = labels(LEAVE_STATUSES, {
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
});

// ── Payroll ──────────────────────────────────────────────────────────────
export const PAYSLIP_STATUSES = ["draft", "approved", "cancelled"] as const;
export type PayslipStatus = (typeof PAYSLIP_STATUSES)[number];
export const PAYSLIP_STATUS_LABELS = labels(PAYSLIP_STATUSES, {
  draft: "Draft",
  approved: "Approved",
  cancelled: "Cancelled",
});

export const SALARY_PAYMENT_STATUSES = ["pending", "partially_paid", "paid"] as const;
export type SalaryPaymentStatus = (typeof SALARY_PAYMENT_STATUSES)[number];
export const SALARY_PAYMENT_STATUS_LABELS = labels(SALARY_PAYMENT_STATUSES, {
  pending: "Pending",
  partially_paid: "Partially Paid",
  paid: "Paid",
});

// ── Salary advances ──────────────────────────────────────────────────────
export const ADVANCE_STATUSES = ["requested", "approved", "rejected", "disbursed", "settled", "cancelled"] as const;
export type AdvanceStatus = (typeof ADVANCE_STATUSES)[number];
export const ADVANCE_STATUS_LABELS = labels(ADVANCE_STATUSES, {
  requested: "Requested",
  approved: "Approved — not paid",
  rejected: "Rejected",
  disbursed: "Paid — recovering",
  settled: "Settled",
  cancelled: "Cancelled",
});

// ── Income ───────────────────────────────────────────────────────────────
export const INCOME_CATEGORIES = [
  "website_development",
  "digital_marketing",
  "seo_services",
  "social_media_management",
  "hotel_revenue_management",
  "ota_setup",
  "consulting",
  "other_income",
] as const;
export type IncomeCategory = (typeof INCOME_CATEGORIES)[number];
export const INCOME_CATEGORY_LABELS = labels(INCOME_CATEGORIES, {
  website_development: "Website Development",
  digital_marketing: "Digital Marketing",
  seo_services: "SEO Services",
  social_media_management: "Social Media Management",
  hotel_revenue_management: "Hotel Revenue Management",
  ota_setup: "OTA Setup",
  consulting: "Consulting",
  other_income: "Other Income",
});

export const INCOME_STATUSES = ["received", "pending", "cancelled"] as const;
export type IncomeStatus = (typeof INCOME_STATUSES)[number];
export const INCOME_STATUS_LABELS = labels(INCOME_STATUSES, {
  received: "Received",
  pending: "Pending",
  cancelled: "Cancelled",
});

// ── Expenses ─────────────────────────────────────────────────────────────
export const EXPENSE_CATEGORIES = [
  "staff_salary",
  "office_rent",
  "electricity",
  "internet",
  "software_subscriptions",
  "marketing_advertising",
  "travel",
  "food_refreshments",
  "hardware_equipment",
  "maintenance",
  "other_expenses",
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];
export const EXPENSE_CATEGORY_LABELS = labels(EXPENSE_CATEGORIES, {
  staff_salary: "Staff Salary",
  office_rent: "Office Rent",
  electricity: "Electricity",
  internet: "Internet",
  software_subscriptions: "Software Subscriptions",
  marketing_advertising: "Marketing & Advertising",
  travel: "Travel",
  food_refreshments: "Food & Refreshments",
  hardware_equipment: "Hardware & Equipment",
  maintenance: "Maintenance",
  other_expenses: "Other Expenses",
});

export const EXPENSE_STATUSES = ["pending_approval", "approved", "rejected", "paid", "cancelled"] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];
export const EXPENSE_STATUS_LABELS = labels(EXPENSE_STATUSES, {
  pending_approval: "Pending Approval",
  approved: "Approved — unpaid",
  rejected: "Rejected",
  paid: "Paid",
  cancelled: "Cancelled",
});

// ── Funding & loans ──────────────────────────────────────────────────────
export const FUNDING_TYPES = [
  "owner_investment",
  "personal_capital",
  "business_funding",
  "external_investment",
  "business_loan",
  "other_funding",
] as const;
export type FundingType = (typeof FUNDING_TYPES)[number];
export const FUNDING_TYPE_LABELS = labels(FUNDING_TYPES, {
  owner_investment: "Owner Investment",
  personal_capital: "Personal Capital",
  business_funding: "Business Funding",
  external_investment: "External Investment",
  business_loan: "Business Loan",
  other_funding: "Other Funding",
});
/** Funding types that may be marked repayable (a liability) instead of capital. */
export const REPAYABLE_FUNDING_TYPES = ["business_funding", "other_funding"] as const satisfies readonly FundingType[];

export const FUNDING_STATUSES = ["active", "repaid", "cancelled"] as const;
export type FundingStatus = (typeof FUNDING_STATUSES)[number];
export const FUNDING_STATUS_LABELS = labels(FUNDING_STATUSES, {
  active: "Active",
  repaid: "Fully Repaid",
  cancelled: "Cancelled",
});

export const LOAN_STATUSES = ["active", "closed", "cancelled"] as const;
export type LoanStatus = (typeof LOAN_STATUSES)[number];
export const LOAN_STATUS_LABELS = labels(LOAN_STATUSES, {
  active: "Active",
  closed: "Closed",
  cancelled: "Cancelled",
});

export const INTEREST_METHODS = ["reducing_balance", "flat"] as const;
export type InterestMethod = (typeof INTEREST_METHODS)[number];
export const INTEREST_METHOD_LABELS = labels(INTEREST_METHODS, {
  reducing_balance: "Reducing balance (EMI)",
  flat: "Flat rate",
});

// ── Bank, cash & ledger ──────────────────────────────────────────────────
export const FINANCIAL_ACCOUNT_TYPES = ["bank", "cash"] as const;
export type FinancialAccountType = (typeof FINANCIAL_ACCOUNT_TYPES)[number];
export const FINANCIAL_ACCOUNT_TYPE_LABELS = labels(FINANCIAL_ACCOUNT_TYPES, {
  bank: "Bank account",
  cash: "Cash in hand",
});

export const BANK_TRANSACTION_TYPES = ["deposit", "withdrawal", "transfer"] as const;
export type BankTransactionType = (typeof BANK_TRANSACTION_TYPES)[number];
export const BANK_TRANSACTION_TYPE_LABELS = labels(BANK_TRANSACTION_TYPES, {
  deposit: "Deposit",
  withdrawal: "Withdrawal",
  transfer: "Transfer",
});

export const LEDGER_ACCOUNT_TYPES = ["asset", "liability", "equity", "income", "expense"] as const;
export type LedgerAccountType = (typeof LEDGER_ACCOUNT_TYPES)[number];
export const LEDGER_ACCOUNT_TYPE_LABELS = labels(LEDGER_ACCOUNT_TYPES, {
  asset: "Asset",
  liability: "Liability",
  equity: "Equity",
  income: "Income",
  expense: "Expense",
});
/** Account types whose normal balance is a debit. */
export const DEBIT_NORMAL_TYPES = ["asset", "expense"] as const satisfies readonly LedgerAccountType[];

/** What created a journal entry. Every automatic posting names its source record. */
export const JOURNAL_SOURCE_TYPES = [
  "manual",
  "opening_balance",
  "invoice",
  "customer_payment",
  "income",
  "expense",
  "funding",
  "loan",
  "loan_repayment",
  "payslip",
  "salary_advance",
  "bank_transaction",
] as const;
export type JournalSourceType = (typeof JOURNAL_SOURCE_TYPES)[number];
export const JOURNAL_SOURCE_LABELS = labels(JOURNAL_SOURCE_TYPES, {
  manual: "Manual journal",
  opening_balance: "Opening balance",
  invoice: "Invoice",
  customer_payment: "Customer payment",
  income: "Income",
  expense: "Expense",
  funding: "Funding",
  loan: "Loan",
  loan_repayment: "Loan repayment",
  payslip: "Payroll",
  salary_advance: "Salary advance",
  bank_transaction: "Bank / cash transaction",
});

/** Categories for uploaded files. Each decides who may upload and read the file (see file.service). */
export const FILE_CATEGORIES = [
  "employee_photo",
  "employee_document",
  "income_receipt",
  "expense_bill",
  "funding_document",
  "loan_document",
] as const;
export type FileCategory = (typeof FILE_CATEGORIES)[number];
