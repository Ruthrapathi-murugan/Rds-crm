import {
  BadgeIndianRupee,
  BarChart3,
  BriefcaseBusiness,
  CalendarCheck2,
  CalendarOff,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  HandCoins,
  IndianRupee,
  Landmark,
  Layers,
  LayoutDashboard,
  LineChart,
  ListChecks,
  PiggyBank,
  Receipt,
  ReceiptIndianRupee,
  ScrollText,
  Settings,
  Settings2,
  TrendingDown,
  TrendingUp,
  UserCog,
  UserPlus,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import type { Permission } from "@/lib/permissions";

/** `permission`: required permission, or a list where any one is enough. Omit for every signed-in user. */
export type NavItem = { title: string; href: string; icon: LucideIcon; permission?: Permission | readonly Permission[] };
/** `collapsible` groups render as an expandable section (open by default). */
export type NavGroup = { label: string; items: NavItem[]; collapsible?: boolean };

export function canSeeNavItem(item: NavItem, permissions: readonly Permission[]) {
  if (!item.permission) return true;
  const required: readonly Permission[] = typeof item.permission === "string" ? [item.permission] : item.permission;
  return required.some((p) => permissions.includes(p));
}

export const NAV_GROUPS: NavGroup[] = [
  {
    label: "Overview",
    items: [{ title: "Dashboard", href: "/dashboard", icon: LayoutDashboard }],
  },
  {
    label: "Sales",
    items: [
      { title: "Leads", href: "/leads", icon: UserPlus, permission: "leads:read" },
      { title: "Customers", href: "/customers", icon: BriefcaseBusiness, permission: "customers:read" },
      { title: "Quotations", href: "/quotations", icon: FileText, permission: "quotations:read" },
    ],
  },
  {
    label: "Delivery",
    items: [
      { title: "Projects", href: "/projects", icon: FolderKanban, permission: "projects:read" },
      { title: "Tasks", href: "/tasks", icon: ListChecks, permission: "tasks:read" },
      { title: "Services", href: "/services", icon: Layers, permission: "services:read" },
    ],
  },
  {
    label: "Finance",
    items: [
      { title: "Invoices", href: "/invoices", icon: Receipt, permission: "invoices:read" },
      { title: "Payments", href: "/payments", icon: IndianRupee, permission: "payments:read" },
      { title: "Reports", href: "/reports", icon: BarChart3, permission: "reports:read" },
    ],
  },
  {
    // Attendance, leave, payroll and advances are open to every user: without
    // the module permission the pages show only the signed-in employee's own records.
    label: "Accounts & HR Management",
    collapsible: true,
    items: [
      { title: "Accounts Dashboard", href: "/accounts", icon: LineChart },
      { title: "Employee Management", href: "/accounts/employees", icon: Users, permission: "hr:read" },
      { title: "Attendance Management", href: "/accounts/attendance", icon: CalendarCheck2 },
      { title: "Leave Management", href: "/accounts/leave", icon: CalendarOff },
      { title: "Salary & Payroll", href: "/accounts/payroll", icon: BadgeIndianRupee },
      { title: "Salary Advances", href: "/accounts/advances", icon: HandCoins },
      { title: "Income Management", href: "/accounts/income", icon: TrendingUp, permission: "accounts:read" },
      { title: "Expense Management", href: "/accounts/expenses", icon: TrendingDown, permission: "accounts:read" },
      { title: "Funding & Investments", href: "/accounts/funding", icon: PiggyBank, permission: "accounts:read" },
      { title: "Loan Management", href: "/accounts/loans", icon: Landmark, permission: "accounts:read" },
      { title: "Bank & Cash Management", href: "/accounts/banking", icon: Wallet, permission: "accounts:read" },
      { title: "Invoices & Payments", href: "/accounts/billing", icon: ReceiptIndianRupee, permission: ["invoices:read", "payments:read"] },
      { title: "Financial Reports", href: "/accounts/reports", icon: FileSpreadsheet, permission: ["accounts:read", "payroll:read", "hr:read"] },
      { title: "GST & Tax Management", href: "/accounts/gst", icon: Receipt, permission: "accounts:read" },
      { title: "Settings", href: "/accounts/settings", icon: Settings2, permission: "accounts:settings" },
    ],
  },
  {
    label: "Administration",
    items: [
      { title: "Settings", href: "/settings", icon: Settings, permission: "settings:manage" },
      { title: "Users", href: "/settings/users", icon: UserCog, permission: "users:manage" },
      { title: "Audit log", href: "/settings/audit", icon: ScrollText, permission: "audit:read" },
    ],
  },
];
