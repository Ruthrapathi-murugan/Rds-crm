/**
 * Chart of accounts: the system ledger accounts every automatic posting
 * uses, and the rules that pick an account for a business event. Keeping
 * these mappings in one place means reports (P&L, balance sheet, GST) and
 * postings can never disagree.
 */
import {
  DEBIT_NORMAL_TYPES,
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_LABELS,
  INCOME_CATEGORIES,
  INCOME_CATEGORY_LABELS,
  type ExpenseCategory,
  type FundingType,
  type IncomeCategory,
  type LedgerAccountType,
} from "@/lib/constants";

export type SystemAccountDef = { key: string; code: string; name: string; type: LedgerAccountType; description?: string };

const BASE_ACCOUNTS: SystemAccountDef[] = [
  { key: "accounts_receivable", code: "1200", name: "Accounts Receivable (Customers)", type: "asset", description: "Issued invoices not yet paid." },
  { key: "employee_advances", code: "1300", name: "Salary Advances to Employees", type: "asset", description: "Advances paid to staff, recovered through payroll." },
  { key: "gst_input", code: "1400", name: "GST Input Tax Credit", type: "asset", description: "GST paid on purchases and expenses." },
  { key: "gst_output_cgst", code: "2100", name: "CGST Payable (Output)", type: "liability" },
  { key: "gst_output_sgst", code: "2110", name: "SGST Payable (Output)", type: "liability" },
  { key: "gst_output_igst", code: "2120", name: "IGST Payable (Output)", type: "liability" },
  { key: "salary_payable", code: "2200", name: "Salaries Payable", type: "liability", description: "Approved net salaries not yet paid." },
  { key: "payroll_deductions_payable", code: "2210", name: "Payroll Deductions Payable", type: "liability", description: "PF, ESI, professional tax and other amounts withheld from salaries." },
  { key: "loans_payable", code: "2300", name: "Loans Payable", type: "liability", description: "Outstanding principal on business loans." },
  { key: "other_borrowings", code: "2310", name: "Other Borrowings (Repayable Funding)", type: "liability" },
  { key: "owner_capital", code: "3000", name: "Owner's Capital", type: "equity", description: "Owner investment and personal capital put into the business." },
  { key: "investor_capital", code: "3010", name: "Investor Capital", type: "equity" },
  { key: "other_capital", code: "3020", name: "Grants & Other Capital Funding", type: "equity" },
  { key: "owner_drawings", code: "3100", name: "Owner's Drawings", type: "equity", description: "Money taken out of the business by the owner." },
  { key: "opening_balance_equity", code: "3200", name: "Opening Balance Equity", type: "equity", description: "Balancing account for opening balances." },
  { key: "retained_earnings", code: "3900", name: "Retained Earnings", type: "equity" },
  { key: "invoice_revenue", code: "4000", name: "Service Revenue (Invoiced)", type: "income", description: "Taxable value of issued CRM invoices." },
  { key: "salary_expense", code: "5000", name: "Salaries & Wages", type: "expense" },
  { key: "interest_expense", code: "5900", name: "Interest Expense", type: "expense" },
  { key: "bank_charges", code: "5910", name: "Bank Charges", type: "expense" },
];

export const incomeAccountKey = (category: IncomeCategory) => `income:${category}`;

/** Staff salary paid as an expense shares the payroll salary account. */
export const expenseAccountKey = (category: ExpenseCategory) =>
  category === "staff_salary" ? "salary_expense" : `expense:${category}`;

export const SYSTEM_ACCOUNTS: SystemAccountDef[] = [
  ...BASE_ACCOUNTS,
  ...INCOME_CATEGORIES.map((category, i) => ({
    key: incomeAccountKey(category),
    code: String(4100 + i * 10),
    name: INCOME_CATEGORY_LABELS[category],
    type: "income" as const,
  })),
  ...EXPENSE_CATEGORIES.filter((c) => c !== "staff_salary").map((category, i) => ({
    key: expenseAccountKey(category),
    code: String(5100 + i * 10),
    name: EXPENSE_CATEGORY_LABELS[category],
    type: "expense" as const,
  })),
];

/** Code ranges for the ledger accounts of bank and cash accounts. */
export const CASH_CODE_BASE = 1000;
export const BANK_CODE_BASE = 1100;

/**
 * Funding never counts as revenue: capital goes to equity, repayable funding
 * and loans to a liability.
 */
export function fundingCreditAccountKey(type: FundingType, repayable: boolean): string {
  switch (type) {
    case "owner_investment":
    case "personal_capital":
      return "owner_capital";
    case "external_investment":
      return "investor_capital";
    case "business_loan":
      return "loans_payable";
    default:
      return repayable ? "other_borrowings" : "other_capital";
  }
}

export function isDebitNormal(type: LedgerAccountType) {
  return (DEBIT_NORMAL_TYPES as readonly string[]).includes(type);
}

/** Balance in the account's normal direction (positive = normal). */
export function signedBalance(type: LedgerAccountType, debitPaise: number, creditPaise: number) {
  return isDebitNormal(type) ? debitPaise - creditPaise : creditPaise - debitPaise;
}
