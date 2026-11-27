import "server-only";
import { Types } from "mongoose";
import { monthsRange, shortMonthLabel, trendMonths, type ResolvedPeriod } from "@/lib/accounts/period";
import { QUOTA_LEAVE_TYPES, WORKING_EMPLOYMENT_STATUSES, type AttendanceStatus, type QuotaLeaveType } from "@/lib/constants";
import { dayKeyOf, leaveYearBounds, monthKeyOf } from "@/lib/hr/calendar";
import { connectToDatabase } from "@/lib/mongodb";
import { endOfDayIST, parseDateInputIST, startOfDayIST } from "@/lib/utils/date";
import { AttendanceModel } from "@/models/attendance";
import { EmployeeModel } from "@/models/employee";
import { FundingModel } from "@/models/funding";
import { IncomeModel } from "@/models/income";
import { InvoiceModel } from "@/models/invoice";
import { LeaveRequestModel } from "@/models/leave-request";
import { LoanModel } from "@/models/loan";
import { PayslipModel } from "@/models/payslip";
import { SalaryAdvanceModel } from "@/models/salary-advance";
import type { SessionUser } from "@/types";
import { monthlyAttendanceSummaries } from "../hr/attendance-summary";
import { getOwnEmployee } from "../hr/employee-access";
import { getAccountsSettings } from "./settings.service";
import { monthlyCashFlow, monthlyIncomeExpense, profitAndLoss, recentJournalEntries } from "./financial-reports.service";
import { moneyAccountBalances } from "./money-accounts";

const sumField = async (
  model: typeof InvoiceModel | typeof IncomeModel | typeof FundingModel | typeof LoanModel,
  match: Record<string, unknown>,
  field: string,
) => {
  const [row] = await (model as typeof InvoiceModel).aggregate<{ total: number; count: number }>([
    { $match: match },
    { $group: { _id: null, total: { $sum: `$${field}` }, count: { $sum: 1 } } },
  ]);
  return { total: row?.total ?? 0, count: row?.count ?? 0 };
};

/** Company financial figures for the dashboard (accounts:read). */
export async function financialDashboard(period: ResolvedPeriod) {
  await connectToDatabase();
  const range = { from: period.from, to: period.to };
  const months = trendMonths(period);
  const trendRange = monthsRange(months);

  const [pl, balances, invoices, pendingIncome, funding, fundingAllTime, loans, pendingSalaries, trend, cashFlow, salaryRows, recent] =
    await Promise.all([
      profitAndLoss(range),
      moneyAccountBalances(),
      sumField(InvoiceModel, { status: { $in: ["sent", "partially_paid"] }, balancePaise: { $gt: 0 } }, "balancePaise"),
      sumField(IncomeModel, { status: "pending" }, "amountPaise"),
      sumField(FundingModel, { status: { $ne: "cancelled" }, receivedAt: { $gte: range.from, $lte: range.to } }, "amountPaise"),
      sumField(FundingModel, { status: { $ne: "cancelled" } }, "amountPaise"),
      sumField(LoanModel, { status: "active" }, "outstandingPaise"),
      PayslipModel.aggregate<{ total: number; count: number }>([
        { $match: { status: "approved", paymentStatus: { $ne: "paid" } } },
        { $group: { _id: null, total: { $sum: { $subtract: ["$netPaise", "$paidPaise"] } }, count: { $sum: 1 } } },
      ]),
      monthlyIncomeExpense(months),
      monthlyCashFlow(months),
      PayslipModel.aggregate<{ _id: string; gross: number; net: number; paid: number; count: number }>([
        { $match: { status: "approved", month: { $gte: months[0], $lte: months[months.length - 1] } } },
        { $group: { _id: "$month", gross: { $sum: "$grossEarningsPaise" }, net: { $sum: "$netPaise" }, paid: { $sum: "$paidPaise" }, count: { $sum: 1 } } },
      ]),
      recentJournalEntries(8),
    ]);

  const salaryByMonth = new Map(salaryRows.map((r) => [r._id, r]));
  const salaryExpensePaise = pl.expenses.filter((e) => e.key === "salary_expense").reduce((s, e) => s + e.amountPaise, 0);

  return {
    period,
    trendRange: { from: trendRange.from.toISOString(), to: trendRange.to.toISOString() },
    cards: {
      incomePaise: pl.incomePaise,
      expensePaise: pl.expensePaise,
      netProfitPaise: pl.netProfitPaise,
      bankBalancePaise: balances.filter((b) => b.type === "bank").reduce((s, b) => s + b.balancePaise, 0),
      bankAccounts: balances.filter((b) => b.type === "bank").length,
      cashPaise: balances.filter((b) => b.type === "cash").reduce((s, b) => s + b.balancePaise, 0),
      pendingClientPaise: invoices.total + pendingIncome.total,
      pendingInvoices: invoices.count,
      pendingIncomeCount: pendingIncome.count,
      salaryExpensePaise,
      pendingSalariesPaise: pendingSalaries[0]?.total ?? 0,
      pendingPayslips: pendingSalaries[0]?.count ?? 0,
      fundingPaise: funding.total,
      fundingAllTimePaise: fundingAllTime.total,
      outstandingLoansPaise: loans.total,
      activeLoans: loans.count,
    },
    trend: trend.map((t) => ({ ...t, label: shortMonthLabel(t.month) })),
    cashFlow: cashFlow.map((c) => ({ ...c, label: shortMonthLabel(c.month) })),
    expenseBreakdown: [...pl.expenses].sort((a, b) => b.amountPaise - a.amountPaise),
    salary: months.map((m) => {
      const r = salaryByMonth.get(m);
      return { month: m, label: shortMonthLabel(m), grossPaise: r?.gross ?? 0, netPaise: r?.net ?? 0, paidPaise: r?.paid ?? 0, payslips: r?.count ?? 0 };
    }),
    balances,
    recent,
  };
}

/** People figures for HR managers (no company financials). */
export async function hrOverview(now: Date) {
  await connectToDatabase();
  const settings = await getAccountsSettings();
  const todayKey = dayKeyOf(now);
  const today = startOfDayIST(now);
  const month = monthKeyOf(now);
  const activeEmployees = await EmployeeModel.find({ isActive: true, status: { $in: WORKING_EMPLOYMENT_STATUSES }, joiningDate: { $lte: endOfDayIST(now) } })
    .select("_id")
    .lean();
  const ids = activeEmployees.map((e) => e._id);
  const [attendance, pendingLeave, onLeaveToday, payroll, advances, requestedAdvances] = await Promise.all([
    AttendanceModel.aggregate<{ _id: AttendanceStatus; count: number }>([
      { $match: { date: today, employee: { $in: ids } } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    LeaveRequestModel.countDocuments({ status: "pending" }),
    LeaveRequestModel.countDocuments({ status: "approved", fromDate: { $lte: today }, toDate: { $gte: today } }),
    PayslipModel.aggregate<{ _id: string; count: number; net: number; paid: number }>([
      { $match: { month, status: { $ne: "cancelled" } } },
      { $group: { _id: "$status", count: { $sum: 1 }, net: { $sum: "$netPaise" }, paid: { $sum: "$paidPaise" } } },
    ]),
    SalaryAdvanceModel.aggregate<{ total: number; count: number }>([
      { $match: { status: "disbursed" } },
      { $group: { _id: null, total: { $sum: { $subtract: ["$approvedPaise", "$recoveredPaise"] } }, count: { $sum: 1 } } },
    ]),
    SalaryAdvanceModel.countDocuments({ status: "requested" }),
  ]);
  const counts = Object.fromEntries(attendance.map((a) => [a._id, a.count])) as Partial<Record<AttendanceStatus, number>>;
  const marked = attendance.reduce((s, a) => s + a.count, 0);
  const weekday = new Date(`${todayKey}T00:00:00Z`).getUTCDay();
  const holiday = settings.hr.holidays.find((h) => h.date === todayKey);
  const payrollBy = Object.fromEntries(payroll.map((p) => [p._id, p]));
  return {
    activeEmployees: ids.length,
    today: {
      isWeeklyOff: settings.hr.weeklyOffDays.includes(weekday),
      holiday: holiday?.name ?? null,
      present: (counts.present ?? 0) + (counts.half_day ?? 0),
      halfDay: counts.half_day ?? 0,
      absent: counts.absent ?? 0,
      onLeave: Math.max(counts.leave ?? 0, onLeaveToday),
      notMarked: Math.max(0, ids.length - marked),
    },
    pendingLeave,
    payroll: {
      month,
      generated: payroll.reduce((s, p) => s + p.count, 0),
      drafts: payrollBy.draft?.count ?? 0,
      approved: payrollBy.approved?.count ?? 0,
      netPaise: payroll.reduce((s, p) => s + p.net, 0),
      paidPaise: payroll.reduce((s, p) => s + p.paid, 0),
    },
    advances: { outstandingPaise: advances[0]?.total ?? 0, count: advances[0]?.count ?? 0, requested: requestedAdvances },
  };
}

/** The signed-in employee's own figures (self-service). Null when the login is not linked to an employee. */
export async function myHrSummary(user: SessionUser, now: Date) {
  const own = await getOwnEmployee(user);
  if (!own) return null;
  const settings = await getAccountsSettings();
  const month = monthKeyOf(now);
  const todayKey = dayKeyOf(now);
  const employeeId = new Types.ObjectId(own.id);
  const year = leaveYearBounds(todayKey, settings.hr.leaveYearStartMonth);
  const yearStart = parseDateInputIST(year.fromKey);
  const yearEnd = endOfDayIST(parseDateInputIST(year.toKey));

  const [summaries, todayRecord, leaves, pendingLeave, payslip, advance] = await Promise.all([
    monthlyAttendanceSummaries([own.id], month, { now, settings: settings.hr }),
    AttendanceModel.findOne({ employee: employeeId, date: startOfDayIST(now) }).select("status checkInAt checkOutAt").lean(),
    LeaveRequestModel.aggregate<{ _id: string; days: number }>([
      { $match: { employee: employeeId, status: "approved", fromDate: { $lte: yearEnd }, toDate: { $gte: yearStart } } },
      { $group: { _id: "$type", days: { $sum: "$days" } } },
    ]),
    LeaveRequestModel.countDocuments({ employee: employeeId, status: "pending" }),
    PayslipModel.findOne({ employee: employeeId, status: "approved" }).sort({ month: -1 }).select("month netPaise paidPaise paymentStatus").lean(),
    SalaryAdvanceModel.aggregate<{ total: number }>([
      { $match: { employee: employeeId, status: "disbursed" } },
      { $group: { _id: null, total: { $sum: { $subtract: ["$approvedPaise", "$recoveredPaise"] } } } },
    ]),
  ]);
  const quota: Record<QuotaLeaveType, number> = {
    casual: settings.hr.casualLeaveQuota,
    sick: settings.hr.sickLeaveQuota,
    paid: settings.hr.paidLeaveQuota,
  };
  const used = new Map(leaves.map((l) => [l._id, l.days]));
  return {
    employee: own,
    month,
    attendance: summaries.get(own.id) ?? null,
    today: todayRecord
      ? {
          status: todayRecord.status as AttendanceStatus,
          checkInAt: todayRecord.checkInAt?.toISOString() ?? null,
          checkOutAt: todayRecord.checkOutAt?.toISOString() ?? null,
        }
      : null,
    leaveYear: year.label,
    leaveBalance: QUOTA_LEAVE_TYPES.map((type) => ({
      type,
      quota: quota[type],
      used: used.get(type) ?? 0,
      remaining: Math.max(0, quota[type] - (used.get(type) ?? 0)),
    })),
    unpaidLeaveDays: used.get("unpaid") ?? 0,
    pendingLeave,
    latestPayslip: payslip
      ? {
          id: payslip._id.toString(),
          month: payslip.month,
          netPaise: payslip.netPaise ?? 0,
          paidPaise: payslip.paidPaise ?? 0,
          paymentStatus: payslip.paymentStatus,
        }
      : null,
    outstandingAdvancePaise: advance[0]?.total ?? 0,
  };
}
