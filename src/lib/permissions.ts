import type { Role } from "@/lib/constants";

/**
 * Role-based permissions. Every protected API operation and page checks one
 * of these on the server; the UI uses the same map only to hide controls.
 *
 * `records:all` lets a user see every record. Without it (Staff), lists and
 * lookups are limited to records assigned to or created by the user.
 */
export const PERMISSIONS = [
  "records:all",
  "leads:read",
  "leads:write",
  "leads:archive",
  "leads:convert",
  "customers:read",
  "customers:write",
  "customers:archive",
  "services:read",
  "services:manage",
  "projects:read",
  "projects:write",
  "projects:archive",
  "tasks:read",
  "tasks:write",
  "quotations:read",
  "quotations:write",
  "invoices:read",
  "invoices:write",
  "invoices:cancel",
  "payments:read",
  "payments:write",
  "payments:void",
  "reports:read",
  "users:manage",
  "settings:manage",
  "audit:read",
  // ── Accounts & HR ──
  // Every signed-in user linked to an employee record gets self-service
  // (own attendance, leave, payslips, advance requests) without a permission.
  /** Employee directory and profiles (no salary figures). */
  "hr:read",
  /** Add, edit and deactivate employees; upload employee documents. */
  "hr:write",
  /** See everyone's attendance; mark and correct attendance. */
  "attendance:manage",
  /** Approve or reject leave requests. */
  "leave:approve",
  /** Salary structures, payslips and payroll reports for all employees. */
  "payroll:read",
  /** Generate and adjust draft payroll. */
  "payroll:manage",
  /** Approve payroll (posts salary expense to the ledger). */
  "payroll:approve",
  /** Record salary and salary-advance payments. */
  "payroll:pay",
  /** Approve or reject salary advance requests. */
  "advances:approve",
  /** Company financial information: dashboard, income, expenses, funding, loans, bank balances, ledgers. */
  "accounts:read",
  /** Record income, expenses, funding, loans and bank/cash transactions. */
  "accounts:write",
  /** Approve or reject expenses. */
  "expenses:approve",
  /** Manual journal entries, chart of accounts and bank reconciliation. */
  "journals:write",
  /** HR and accounting settings (shift times, leave quotas, holidays, default accounts). */
  "accounts:settings",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const MANAGER: readonly Permission[] = [
  "records:all",
  "leads:read",
  "leads:write",
  "leads:archive",
  "leads:convert",
  "customers:read",
  "customers:write",
  "customers:archive",
  "services:read",
  "projects:read",
  "projects:write",
  "projects:archive",
  "tasks:read",
  "tasks:write",
  "quotations:read",
  "quotations:write",
  "invoices:read",
  "invoices:write",
  "invoices:cancel",
  "payments:read",
  "payments:write",
  "reports:read",
];

const STAFF: readonly Permission[] = [
  "leads:read",
  "leads:write",
  "leads:convert",
  "customers:read",
  "customers:write",
  "services:read",
  "projects:read",
  "projects:write",
  "tasks:read",
  "tasks:write",
  "quotations:read",
];

/** Transactions, invoices and reports. Pays salaries but cannot approve payroll or expenses. */
const ACCOUNTANT: readonly Permission[] = [
  "records:all",
  "customers:read",
  "services:read",
  "projects:read",
  "quotations:read",
  "quotations:write",
  "invoices:read",
  "invoices:write",
  "invoices:cancel",
  "payments:read",
  "payments:write",
  "payments:void",
  "reports:read",
  "hr:read",
  "payroll:read",
  "payroll:pay",
  "accounts:read",
  "accounts:write",
  "journals:write",
];

/** Employees, attendance, leave and payroll preparation. No company financials. */
const HR_MANAGER: readonly Permission[] = [
  "hr:read",
  "hr:write",
  "attendance:manage",
  "leave:approve",
  "payroll:read",
  "payroll:manage",
  "advances:approve",
];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  super_admin: PERMISSIONS,
  admin: PERMISSIONS,
  manager: MANAGER,
  accountant: ACCOUNTANT,
  hr_manager: HR_MANAGER,
  staff: STAFF,
};

/** Higher rank can manage lower ranks. */
export const ROLE_RANK: Record<Role, number> = {
  super_admin: 4,
  admin: 3,
  manager: 2,
  accountant: 2,
  hr_manager: 2,
  staff: 1,
};

/** True when the user holds at least one of the permissions. */
export function hasAnyPermission(user: { permissions: readonly string[] } | null | undefined, permissions: readonly Permission[]) {
  return permissions.some((p) => hasPermission(user, p));
}

export function permissionsFor(role: Role): Permission[] {
  return [...ROLE_PERMISSIONS[role]];
}

export function hasPermission(user: { permissions: readonly string[] } | null | undefined, permission: Permission) {
  return Boolean(user?.permissions.includes(permission));
}

/**
 * Whether `actor` may create, edit or deactivate a user with `targetRole`.
 * Super Admins manage everyone; Admins manage Managers and Staff only.
 */
export function canManageRole(actorRole: Role, targetRole: Role): boolean {
  if (actorRole === "super_admin") return true;
  return ROLE_RANK[actorRole] > ROLE_RANK[targetRole] && ROLE_PERMISSIONS[actorRole].includes("users:manage");
}
