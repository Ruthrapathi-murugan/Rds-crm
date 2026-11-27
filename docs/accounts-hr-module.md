# Accounts & HR Management module

Integrated into the existing RDS CRM (Next.js 16 · MongoDB/Mongoose · DB-backed sessions). It reuses the CRM's
login, roles, UI kit, list/detail page pattern, activity/audit log, PDF engine and customers/projects/invoices.
Nothing in the CRM was replaced.

## 1. What was reused instead of rebuilt

| Requirement | Reused from the CRM |
| --- | --- |
| Clients for income / invoices | `Customer`, `Project` collections (pickers via `/api/customers/options`, `/api/projects/options`) |
| Invoices & payments (§13) | Existing `/invoices`, `/payments` modules. The new **Invoices & Payments** page (`/accounts/billing`) is a hub over them; issuing/cancelling an invoice and recording/voiding a payment now also post to the ledger. |
| Audit logs | `ActivityLog` (`logActivity(..., sensitive: true)` for every money / permission event); new event groups appear in Settings → Audit log |
| Auth & RBAC | Same sessions; two new roles (`accountant`, `hr_manager`) and new permissions in `src/lib/permissions.ts` |
| PDFs | `@react-pdf/renderer` setup (`lib/pdf/*`): payslips, report PDFs |
| Client outstanding report | `receivablesAging()` in `report.service.ts` |

## 2. Roles

| Role | Access |
| --- | --- |
| Super Admin / Admin | Everything (unchanged), including approving payroll and expenses |
| Manager (existing) | Unchanged CRM access; no company financials or HR |
| Accountant (new) | Invoices, payments, income, expenses, funding, loans, bank/cash, journals, ledgers, reports, GST; views payroll and **pays** salaries; cannot approve payroll/expenses |
| HR Manager (new) | Employees, attendance, leave approval, payroll preparation, advance approval; no company financials |
| Staff | CRM as before + self-service: own attendance (check-in/out), leave, payslips, advance requests |

Self-service needs no permission: a login linked to an `Employee` (`employee.user`) sees only its own records
(`resolveEmployeeScope()` in `services/hr/employee-access.ts`). Staff never see other salaries or company figures.

## 3. Collections (`src/models`)

`employees`, `attendances`, `leaverequests`, `salarystructures` (versioned salary), `payslips` (payroll),
`salaryadvances`, `ledgeraccounts` (chart of accounts), `financialaccounts` (bank & cash), `banktransactions`,
`journalentries`, `incomes`, `expenses`, `fundings`, `loans`, `loanrepayments`, `storedfiles` (+ GridFS bucket
`uploads`), `accountssettings`. Invoices, payments and audit logs are the existing `invoices`, `payments`,
`activitylogs`.

## 4. Double-entry accounting

`services/accounts/ledger.service.ts` is the only way money reaches the ledger.

* `postJournal(session, { date, narration, source: { type, id, event, label }, lines, user })` — validates
  debits = credits (`lib/accounting/journal-rules.ts`), whole paise, ≥ 2 lines. `source` (type, id, event) has a
  unique index → **the same business event can never be posted twice**.
* `reverseJournal(session, { source, date, narration, user })` — corrections are mirror entries (`<event>:reversal`);
  entries are never edited or deleted.
* Always call inside the same `withTransaction()` as the record write, so a record and its entry commit together.
* System accounts by key: `systemAccountId("salary_payable", session)`; chart in `lib/accounting/chart.ts`.
* Bank/cash accounts: `resolveMoneyAccount(session, accountId | null, method)` → ledger account of the chosen
  account, or the default bank (cash for `cash` method). `assertSufficientBalance()` stops cash going negative.

### Posting rules (source type · event)

| Event | Debit | Credit |
| --- | --- | --- |
| Invoice issued (`invoice` · `issued`) | Accounts Receivable (total) | Service Revenue (taxable) + CGST/SGST/IGST output |
| Customer payment (`customer_payment` · `received`) | Bank/Cash | Accounts Receivable |
| Income received (`income` · `received`) | Bank/Cash | Income category account (`income:<category>`) |
| Expense paid (`expense` · `paid`) | Expense category (`expenseAccountKey`) + GST Input (gst) | Bank/Cash |
| Funding received (`funding` · `received`) | Bank/Cash | `fundingCreditAccountKey(type, repayable)` → Owner's Capital / Investor Capital / Other Capital (equity) or Other Borrowings / Loans Payable (liability). **Never income.** |
| Funding repayment (`funding` · `repayment:<id>`) | Other Borrowings | Bank/Cash |
| Loan disbursed | posted as the loan's Funding record (`funding` · `received`, credit Loans Payable) | |
| Loan repayment (`loan_repayment` · `paid`) | Loans Payable (principal) + Interest Expense (interest) | Bank/Cash |
| Payslip approved (`payslip` · `approved`) | Salaries & Wages (gross earnings) | Salaries Payable (net) + Employee Advances (recovery) + Payroll Deductions Payable (other deductions) |
| Salary paid (`payslip` · `payment:<paymentId>`) | Salaries Payable | Bank/Cash |
| Advance paid (`salary_advance` · `disbursed`) | Employee Advances | Bank/Cash |
| Advance repaid directly (`salary_advance` · `repayment:<id>`) | Bank/Cash | Employee Advances |
| Deposit (`bank_transaction` · `posted`) | Bank/Cash | chosen counter account (e.g. Owner's Capital) |
| Withdrawal (`bank_transaction` · `posted`) | chosen counter account (e.g. Owner's Drawings, Bank Charges) | Bank/Cash |
| Transfer (`bank_transaction` · `posted`) | To account | From account |
| Opening balance (`opening_balance` · `opening`) | Bank/Cash | Opening Balance Equity |
| Manual journal (`manual`) | any (balanced) | any |

Cancel/void of any of the above = `reverseJournal`. Invoices/payments that existed before the ledger are posted
once with **Accounts → Settings → "Post existing invoices & payments"** (`syncCrmPostings`, idempotent).

Reports (trial balance, P&L, balance sheet, cash flow, general ledger, GST) are computed from journal lines only, so
every figure reconciles to the ledger.

## 5. HR rules (all driven by Accounts → Settings; nothing hard-coded)

* `lib/hr/attendance-calc.ts` — `computeTimings()` (late after start + grace, early departure, overtime beyond the
  threshold, full/half-day by worked minutes) and `summarizeMonth()` (working days exclude weekly offs and holidays;
  unmarked past working days are absent; half day = ½; leave split paid/unpaid).
* `services/hr/attendance-summary.ts` — `monthlyAttendanceSummaries(employeeIds, "yyyy-MM")` from the DB.
* `lib/hr/payroll-calc.ts` — `calculatePayroll()`; see the formula at the top of the file.
* One live payslip per employee per month (`payslips.uniqueKey` unique index).
* Leave approval writes `leave` attendance records per working day; cancelling removes them.

## 6. Files

`POST /api/files` (multipart `file`, `category`) → `{ id, filename, … }`; the record's save then calls
`attachFiles(session, user, ids, category, recordId)`. `GET /api/files/:id[?inline=1]`. Type detected from bytes
(PDF/PNG/JPEG/WebP), ≤ 4 MB, read access by category (`services/file.service.ts`). UI: `FileUploadField`,
`AttachmentList` in `components/forms/file-upload-field.tsx`.

## 7. Exports

`exportTable(format, table)` in `services/export.service.tsx` turns one table description (money in paise) into
CSV, Excel (`.xlsx`, `lib/xlsx.ts`, no dependency) or PDF (`lib/pdf/table-report-pdf.tsx`).

## 8. Code layout

| Area | Validation | Service | API | Pages / components |
| --- | --- | --- | --- | --- |
| Employees, attendance, leave | `lib/validations/{employee,attendance,leave}.ts` | `services/hr/{employee,attendance,leave}.service.ts` | `/api/hr/{employees,attendance,leave}` | `/accounts/{employees,attendance,leave}`, `components/hr/*` |
| Payroll, advances | `lib/validations/{payroll,advance}.ts` | `services/hr/{payroll,advance}.service.ts` | `/api/hr/{payroll,advances}` | `/accounts/{payroll,advances}`, `components/payroll/*` |
| Income, expenses, funding, loans | `lib/validations/{income,expense,funding,loan}.ts` | `services/accounts/{income,expense,funding,loan}.service.ts` | `/api/accounts/{income,expenses,funding,loans}` | `/accounts/{income,expenses,funding,loans}`, `components/accounts/*` |
| Bank & cash, journals, settings, billing hub | `lib/validations/{banking,journal,accounts-settings}.ts` | `services/accounts/{banking,journal,accounts-settings}.service.ts` | `/api/accounts/{money-accounts,bank-transactions,journals,ledger-accounts,settings}` | `/accounts/{banking,settings,billing}`, `components/banking/*` |
| Dashboard, reports, GST | — | `services/accounts/{financial-reports,gst,accounts-dashboard}.service.ts` | `/api/accounts/reports/export` | `/accounts`, `/accounts/{reports,gst}`, `components/accounts-reports/*` |

## 9. Setup on an existing database

```bash
npm run db:setup     # builds the new indexes, creates the chart of accounts
```

Then in the app: Accounts → Settings → set working hours, weekly offs, holidays and leave quotas; add bank/cash
accounts with opening balances (Bank & Cash); press "Post existing invoices & payments" once; link staff logins to
employee records (Employee Management).
