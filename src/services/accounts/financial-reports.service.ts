import "server-only";
import { Types } from "mongoose";
import { signedBalance } from "@/lib/accounting/chart";
import {
  FUNDING_TYPE_LABELS,
  JOURNAL_SOURCE_LABELS,
  type FundingStatus,
  type FundingType,
  type JournalSourceType,
  type LedgerAccountType,
  type LoanStatus,
  type PayslipStatus,
  type SalaryPaymentStatus,
} from "@/lib/constants";
import { monthBounds, monthKeyOf } from "@/lib/hr/calendar";
import type { AttendanceMonthSummary } from "@/lib/hr/attendance-calc";
import { connectToDatabase } from "@/lib/mongodb";
import { APP_TIME_ZONE, startOfDayIST } from "@/lib/utils/date";
import { EmployeeModel } from "@/models/employee";
import { FinancialAccountModel } from "@/models/financial-account";
import { FundingModel } from "@/models/funding";
import { JournalEntryModel } from "@/models/journal-entry";
import { LedgerAccountModel } from "@/models/ledger-account";
import { LoanModel } from "@/models/loan";
import { LoanRepaymentModel } from "@/models/loan-repayment";
import { PayslipModel } from "@/models/payslip";
import { monthlyAttendanceSummaries } from "../hr/attendance-summary";
import { monthsBetween, type DateRange } from "../report.service";
import { ledgerAccountBalances } from "./money-accounts";

/**
 * Financial statements and registers. Every money figure here is computed
 * from journal lines, so the trial balance, P&L, balance sheet, cash flow and
 * ledgers always reconcile with each other. Operational registers (payroll,
 * attendance, funding, loans) read their own collections.
 */

export type LedgerAccountInfo = {
  id: string;
  code: string;
  name: string;
  type: LedgerAccountType;
  key: string | null;
  /** True for the ledger account of a bank or cash account. */
  isCash: boolean;
  isActive: boolean;
};

type Totals = { debit: number; credit: number };

export async function listLedgerAccounts(): Promise<LedgerAccountInfo[]> {
  await connectToDatabase();
  const [accounts, money] = await Promise.all([
    LedgerAccountModel.find().sort({ code: 1 }).lean(),
    FinancialAccountModel.find().select("ledgerAccount").lean(),
  ]);
  const cashLedgers = new Set(money.map((m) => m.ledgerAccount.toString()));
  return accounts.map((a) => ({
    id: a._id.toString(),
    code: a.code,
    name: a.name,
    type: a.type as LedgerAccountType,
    key: a.key ?? null,
    isCash: cashLedgers.has(a._id.toString()) || Boolean(a.financialAccount),
    isActive: Boolean(a.isActive),
  }));
}

async function totalsByAccount(range: { from?: Date; to?: Date }): Promise<Map<string, Totals>> {
  const rows = await ledgerAccountBalances(null, range);
  return new Map(rows.map((r) => [r.accountId, { debit: r.debitPaise, credit: r.creditPaise }]));
}

const dayBefore = (date: Date) => new Date(date.getTime() - 1);
const monthExpr = { $dateToString: { format: "%Y-%m", date: "$date", timezone: APP_TIME_ZONE } };

// ── Trial balance ────────────────────────────────────────────────────────

export type TrialBalanceRow = LedgerAccountInfo & { totalDebitPaise: number; totalCreditPaise: number; debitPaise: number; creditPaise: number };

/** Closing balance of every account up to `asOf`, as a net debit or credit. */
export async function trialBalance(asOf: Date) {
  const [accounts, totals] = await Promise.all([listLedgerAccounts(), totalsByAccount({ to: asOf })]);
  const rows: TrialBalanceRow[] = [];
  for (const account of accounts) {
    const t = totals.get(account.id);
    if (!t || (t.debit === 0 && t.credit === 0)) continue;
    const net = t.debit - t.credit;
    rows.push({ ...account, totalDebitPaise: t.debit, totalCreditPaise: t.credit, debitPaise: net > 0 ? net : 0, creditPaise: net < 0 ? -net : 0 });
  }
  const debitPaise = rows.reduce((s, r) => s + r.debitPaise, 0);
  const creditPaise = rows.reduce((s, r) => s + r.creditPaise, 0);
  return { asOf: asOf.toISOString(), rows, debitPaise, creditPaise, balanced: debitPaise === creditPaise };
}

// ── Profit & loss ────────────────────────────────────────────────────────

export type StatementRow = { id: string; code: string; name: string; key: string | null; amountPaise: number };

export async function profitAndLoss(range: DateRange) {
  const [accounts, totals] = await Promise.all([listLedgerAccounts(), totalsByAccount(range)]);
  const pick = (type: "income" | "expense"): StatementRow[] =>
    accounts
      .filter((a) => a.type === type)
      .map((a) => {
        const t = totals.get(a.id) ?? { debit: 0, credit: 0 };
        return { id: a.id, code: a.code, name: a.name, key: a.key, amountPaise: signedBalance(type, t.debit, t.credit) };
      })
      .filter((r) => r.amountPaise !== 0);
  const income = pick("income");
  const expenses = pick("expense");
  const incomePaise = income.reduce((s, r) => s + r.amountPaise, 0);
  const expensePaise = expenses.reduce((s, r) => s + r.amountPaise, 0);
  return {
    from: range.from.toISOString(),
    to: range.to.toISOString(),
    income,
    expenses,
    incomePaise,
    expensePaise,
    netProfitPaise: incomePaise - expensePaise,
  };
}

// ── Balance sheet ────────────────────────────────────────────────────────

export async function balanceSheet(asOf: Date) {
  const [accounts, totals] = await Promise.all([listLedgerAccounts(), totalsByAccount({ to: asOf })]);
  const section = (type: LedgerAccountType): StatementRow[] =>
    accounts
      .filter((a) => a.type === type)
      .map((a) => {
        const t = totals.get(a.id) ?? { debit: 0, credit: 0 };
        return { id: a.id, code: a.code, name: a.name, key: a.key, amountPaise: signedBalance(type, t.debit, t.credit) };
      })
      .filter((r) => r.amountPaise !== 0);
  const sum = (rows: StatementRow[]) => rows.reduce((s, r) => s + r.amountPaise, 0);
  const assets = section("asset");
  const liabilities = section("liability");
  const equity = section("equity");
  // Profit not yet closed to retained earnings (all income − all expenses to date).
  const currentEarningsPaise = sum(section("income")) - sum(section("expense"));
  const assetsPaise = sum(assets);
  const liabilitiesPaise = sum(liabilities);
  const equityPaise = sum(equity) + currentEarningsPaise;
  return {
    asOf: asOf.toISOString(),
    assets,
    liabilities,
    equity,
    currentEarningsPaise,
    assetsPaise,
    liabilitiesPaise,
    equityPaise,
    differencePaise: assetsPaise - liabilitiesPaise - equityPaise,
    balanced: assetsPaise === liabilitiesPaise + equityPaise,
  };
}

// ── Cash flow ────────────────────────────────────────────────────────────

export const CASH_FLOW_SECTIONS = ["operating", "investing", "financing", "opening"] as const;
export type CashFlowSection = (typeof CASH_FLOW_SECTIONS)[number];
export const CASH_FLOW_SECTION_LABELS: Record<CashFlowSection, string> = {
  operating: "Operating activities",
  investing: "Investing activities",
  financing: "Financing activities",
  opening: "Opening balances recorded",
};

const OPERATING_ASSET_KEYS = new Set(["accounts_receivable", "employee_advances", "gst_input"]);
const FINANCING_LIABILITY_KEYS = new Set(["loans_payable", "other_borrowings"]);

/** Which cash-flow activity a movement belongs to, judged by the account on the other side. */
export function classifyCounterAccount(account: Pick<LedgerAccountInfo, "type" | "key">): Exclude<CashFlowSection, "opening"> {
  switch (account.type) {
    case "income":
    case "expense":
      return "operating";
    case "equity":
      return "financing";
    case "liability":
      return account.key && FINANCING_LIABILITY_KEYS.has(account.key) ? "financing" : "operating";
    default:
      return account.key && OPERATING_ASSET_KEYS.has(account.key) ? "operating" : "investing";
  }
}

type CashEntry = { date: Date; source?: { type?: string | null } | null; lines: { account: Types.ObjectId; debitPaise?: number | null; creditPaise?: number | null }[] };

async function cashEntries(range: DateRange, cashIds: Types.ObjectId[]) {
  if (cashIds.length === 0) return [] as CashEntry[];
  return (await JournalEntryModel.find({ date: { $gte: range.from, $lte: range.to }, "lines.account": { $in: cashIds } })
    .select("date source lines")
    .lean()) as CashEntry[];
}

export async function cashFlowStatement(range: DateRange) {
  const accounts = await listLedgerAccounts();
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const cash = accounts.filter((a) => a.isCash);
  const cashIdSet = new Set(cash.map((a) => a.id));
  const cashIds = cash.map((a) => new Types.ObjectId(a.id));
  const [openingRows, closingRows, entries] = await Promise.all([
    cashIds.length ? ledgerAccountBalances(cashIds, { to: dayBefore(range.from) }) : Promise.resolve([]),
    cashIds.length ? ledgerAccountBalances(cashIds, { to: range.to }) : Promise.resolve([]),
    cashEntries(range, cashIds),
  ]);
  const net = (rows: { debitPaise: number; creditPaise: number }[]) => rows.reduce((s, r) => s + r.debitPaise - r.creditPaise, 0);

  const sections = new Map<CashFlowSection, Map<string, number>>(CASH_FLOW_SECTIONS.map((s) => [s, new Map()]));
  let transfersPaise = 0;
  for (const entry of entries) {
    const counters = entry.lines.filter((l) => !cashIdSet.has(l.account.toString()));
    if (counters.length === 0) {
      transfersPaise += entry.lines.reduce((s, l) => s + (l.debitPaise ?? 0), 0);
      continue;
    }
    for (const line of counters) {
      const account = byId.get(line.account.toString());
      if (!account) continue;
      const section: CashFlowSection = entry.source?.type === "opening_balance" ? "opening" : classifyCounterAccount(account);
      const map = sections.get(section)!;
      map.set(account.id, (map.get(account.id) ?? 0) + (line.creditPaise ?? 0) - (line.debitPaise ?? 0));
    }
  }
  const out = CASH_FLOW_SECTIONS.map((section) => {
    const rows = [...sections.get(section)!.entries()]
      .filter(([, amount]) => amount !== 0)
      .map(([id, amountPaise]) => ({ id, code: byId.get(id)?.code ?? "", name: byId.get(id)?.name ?? "", amountPaise }))
      .sort((a, b) => a.code.localeCompare(b.code));
    return { section, label: CASH_FLOW_SECTION_LABELS[section], rows, totalPaise: rows.reduce((s, r) => s + r.amountPaise, 0) };
  });
  const openingPaise = net(openingRows);
  const closingPaise = net(closingRows);
  const netChangePaise = out.reduce((s, x) => s + x.totalPaise, 0);
  return {
    from: range.from.toISOString(),
    to: range.to.toISOString(),
    sections: out,
    openingPaise,
    netChangePaise,
    closingPaise,
    transfersPaise,
    reconciled: openingPaise + netChangePaise === closingPaise,
  };
}

/** Cash received and paid per month (transfers between own accounts and opening balances excluded). */
export async function monthlyCashFlow(months: readonly string[]) {
  const accounts = await listLedgerAccounts();
  const cashIdSet = new Set(accounts.filter((a) => a.isCash).map((a) => a.id));
  const range = { from: monthBounds(months[0]).start, to: monthBounds(months[months.length - 1]).end };
  const entries = await cashEntries(range, [...cashIdSet].map((id) => new Types.ObjectId(id)));
  const byMonth = new Map(months.map((m) => [m, { inflowPaise: 0, outflowPaise: 0 }]));
  for (const entry of entries) {
    if (entry.source?.type === "opening_balance") continue;
    if (entry.lines.every((l) => cashIdSet.has(l.account.toString()))) continue;
    const delta = entry.lines.filter((l) => cashIdSet.has(l.account.toString())).reduce((s, l) => s + (l.debitPaise ?? 0) - (l.creditPaise ?? 0), 0);
    const bucket = byMonth.get(monthKeyOf(entry.date));
    if (!bucket) continue;
    if (delta > 0) bucket.inflowPaise += delta;
    else bucket.outflowPaise += -delta;
  }
  return months.map((month) => {
    const b = byMonth.get(month)!;
    return { month, ...b, netPaise: b.inflowPaise - b.outflowPaise };
  });
}

// ── Monthly income / expense ─────────────────────────────────────────────

/** Amounts per account per IST month for income or expense accounts. */
export async function monthlyByAccountType(type: "income" | "expense", range: DateRange) {
  const accounts = (await listLedgerAccounts()).filter((a) => a.type === type);
  const months = monthsBetween(range);
  const ids = accounts.map((a) => new Types.ObjectId(a.id));
  const rows = ids.length
    ? await JournalEntryModel.aggregate<{ _id: { account: Types.ObjectId; month: string }; debit: number; credit: number }>([
        { $match: { date: { $gte: range.from, $lte: range.to }, "lines.account": { $in: ids } } },
        { $unwind: "$lines" },
        { $match: { "lines.account": { $in: ids } } },
        { $group: { _id: { account: "$lines.account", month: monthExpr }, debit: { $sum: "$lines.debitPaise" }, credit: { $sum: "$lines.creditPaise" } } },
      ])
    : [];
  const cell = new Map(rows.map((r) => [`${r._id.account.toString()}|${r._id.month}`, signedBalance(type, r.debit, r.credit)]));
  const accountRows = accounts
    .map((a) => {
      const values = months.map((m) => cell.get(`${a.id}|${m.key}`) ?? 0);
      return { id: a.id, code: a.code, name: a.name, key: a.key, values, totalPaise: values.reduce((s, v) => s + v, 0) };
    })
    .filter((r) => r.values.some((v) => v !== 0));
  const monthTotals = months.map((_, i) => accountRows.reduce((s, r) => s + r.values[i], 0));
  return { type, months, rows: accountRows, monthTotals, totalPaise: monthTotals.reduce((s, v) => s + v, 0) };
}

/** Income, expenses and profit per month ("yyyy-MM" keys). */
export async function monthlyIncomeExpense(months: readonly string[]) {
  const range = { from: monthBounds(months[0]).start, to: monthBounds(months[months.length - 1]).end };
  const [income, expense] = await Promise.all([monthlyByAccountType("income", range), monthlyByAccountType("expense", range)]);
  return months.map((month) => {
    const i = income.months.findIndex((m) => m.key === month);
    const incomePaise = i >= 0 ? income.monthTotals[i] : 0;
    const expensePaise = i >= 0 ? expense.monthTotals[i] : 0;
    return { month, incomePaise, expensePaise, profitPaise: incomePaise - expensePaise };
  });
}

// ── Journals & ledgers ───────────────────────────────────────────────────

export type JournalRegisterEntry = {
  id: string;
  entryNumber: string;
  date: string;
  narration: string;
  sourceType: JournalSourceType;
  sourceLabel: string;
  sourceId: string | null;
  totalPaise: number;
  isReversal: boolean;
  reversed: boolean;
  lines: { accountId: string; accountCode: string; accountName: string; debitPaise: number; creditPaise: number; memo: string }[];
};

async function toRegister(
  docs: {
    _id: Types.ObjectId;
    entryNumber: string;
    date: Date;
    narration: string;
    source?: { type?: string | null; id?: Types.ObjectId | null; label?: string | null } | null;
    totalPaise: number;
    reversalOf?: Types.ObjectId | null;
    reversedBy?: Types.ObjectId | null;
    lines: { account: Types.ObjectId; debitPaise?: number | null; creditPaise?: number | null; memo?: string | null }[];
  }[],
): Promise<JournalRegisterEntry[]> {
  const ids = [...new Set(docs.flatMap((d) => d.lines.map((l) => l.account.toString())))];
  const accounts = ids.length ? await LedgerAccountModel.find({ _id: { $in: ids } }).select("code name").lean() : [];
  const byId = new Map(accounts.map((a) => [a._id.toString(), a]));
  return docs.map((d) => {
    const type = (d.source?.type ?? "manual") as JournalSourceType;
    return {
      id: d._id.toString(),
      entryNumber: d.entryNumber,
      date: d.date.toISOString(),
      narration: d.narration,
      sourceType: type,
      sourceLabel: d.source?.label || JOURNAL_SOURCE_LABELS[type] || type,
      sourceId: d.source?.id?.toString() ?? null,
      totalPaise: d.totalPaise,
      isReversal: Boolean(d.reversalOf),
      reversed: Boolean(d.reversedBy),
      lines: d.lines.map((l) => ({
        accountId: l.account.toString(),
        accountCode: byId.get(l.account.toString())?.code ?? "",
        accountName: byId.get(l.account.toString())?.name ?? "Unknown account",
        debitPaise: l.debitPaise ?? 0,
        creditPaise: l.creditPaise ?? 0,
        memo: l.memo ?? "",
      })),
    };
  });
}

/** Journal entries in a date range, oldest first (the daily transaction report). */
export async function journalRegister(range: DateRange, limit = 500) {
  await connectToDatabase();
  const filter = { date: { $gte: range.from, $lte: range.to } };
  const [docs, total] = await Promise.all([
    JournalEntryModel.find(filter).sort({ date: 1, _id: 1 }).limit(limit).lean(),
    JournalEntryModel.countDocuments(filter),
  ]);
  const entries = await toRegister(docs);
  return { entries, total, truncated: total > entries.length, totalPaise: entries.reduce((s, e) => s + e.totalPaise, 0) };
}

export async function recentJournalEntries(limit = 8) {
  await connectToDatabase();
  const docs = await JournalEntryModel.find().sort({ date: -1, _id: -1 }).limit(limit).lean();
  return toRegister(docs);
}

/** Where a journal entry's source record can be opened. */
export function journalSourceHref(entry: Pick<JournalRegisterEntry, "sourceType" | "sourceId">): string | null {
  switch (entry.sourceType) {
    case "invoice":
      return entry.sourceId ? `/invoices/${entry.sourceId}` : "/invoices";
    case "customer_payment":
      return "/payments";
    case "income":
      return "/accounts/income";
    case "expense":
      return "/accounts/expenses";
    case "funding":
      return "/accounts/funding";
    case "loan":
    case "loan_repayment":
      return "/accounts/loans";
    case "payslip":
      return "/accounts/payroll";
    case "salary_advance":
      return "/accounts/advances";
    case "bank_transaction":
    case "opening_balance":
      return "/accounts/banking";
    default:
      return null;
  }
}

/** Every posting to one account with a running balance in its normal direction. */
export async function generalLedger(accountId: string, range: DateRange, limit = 2000) {
  await connectToDatabase();
  if (!Types.ObjectId.isValid(accountId)) return null;
  const account = await LedgerAccountModel.findById(accountId).lean();
  if (!account) return null;
  const type = account.type as LedgerAccountType;
  const id = account._id;
  const [[opening], rows] = await Promise.all([
    ledgerAccountBalances([id], { to: dayBefore(range.from) }),
    JournalEntryModel.aggregate<{
      _id: Types.ObjectId;
      entryNumber: string;
      date: Date;
      narration: string;
      source?: { type?: string; label?: string; id?: Types.ObjectId };
      line: { debitPaise?: number; creditPaise?: number; memo?: string };
    }>([
      { $match: { date: { $gte: range.from, $lte: range.to }, "lines.account": id } },
      { $sort: { date: 1, _id: 1 } },
      { $unwind: "$lines" },
      { $match: { "lines.account": id } },
      { $limit: limit + 1 },
      { $project: { entryNumber: 1, date: 1, narration: 1, source: 1, line: "$lines" } },
    ]),
  ]);
  const openingPaise = signedBalance(type, opening?.debitPaise ?? 0, opening?.creditPaise ?? 0);
  let running = openingPaise;
  let debitPaise = 0;
  let creditPaise = 0;
  const lines = rows.slice(0, limit).map((r) => {
    const debit = r.line.debitPaise ?? 0;
    const credit = r.line.creditPaise ?? 0;
    debitPaise += debit;
    creditPaise += credit;
    running += signedBalance(type, debit, credit);
    const sourceType = (r.source?.type ?? "manual") as JournalSourceType;
    return {
      entryId: r._id.toString(),
      entryNumber: r.entryNumber,
      date: r.date.toISOString(),
      narration: r.narration,
      memo: r.line.memo ?? "",
      sourceType,
      sourceLabel: r.source?.label || JOURNAL_SOURCE_LABELS[sourceType] || sourceType,
      debitPaise: debit,
      creditPaise: credit,
      balancePaise: running,
    };
  });
  return {
    account: { id: id.toString(), code: account.code, name: account.name, type },
    openingPaise,
    debitPaise,
    creditPaise,
    closingPaise: running,
    lines,
    truncated: rows.length > limit,
  };
}

// ── Payroll register ─────────────────────────────────────────────────────

export async function salaryReport(range: DateRange) {
  await connectToDatabase();
  const months = monthsBetween(range).map((m) => m.key);
  const docs = await PayslipModel.find({ month: { $gte: months[0], $lte: months[months.length - 1] }, status: { $ne: "cancelled" } })
    .sort({ month: -1, "employeeSnapshot.fullName": 1 })
    .lean();
  const rows = docs.map((d) => ({
    id: d._id.toString(),
    payslipNumber: d.payslipNumber,
    month: d.month,
    employeeId: d.employee.toString(),
    employeeCode: d.employeeSnapshot?.employeeCode ?? "",
    employeeName: d.employeeSnapshot?.fullName ?? "",
    department: d.employeeSnapshot?.department ?? "",
    status: d.status as PayslipStatus,
    paymentStatus: d.paymentStatus as SalaryPaymentStatus,
    payableDays: d.attendance?.payableDays ?? 0,
    workingDays: d.attendance?.workingDays ?? 0,
    grossPaise: d.grossEarningsPaise ?? 0,
    deductionsPaise: d.totalDeductionsPaise ?? 0,
    advancePaise: d.advanceRecoveryPaise ?? 0,
    netPaise: d.netPaise ?? 0,
    paidPaise: d.paidPaise ?? 0,
    balancePaise: d.status === "approved" ? (d.netPaise ?? 0) - (d.paidPaise ?? 0) : 0,
  }));
  const sum = (key: "grossPaise" | "deductionsPaise" | "netPaise" | "paidPaise" | "balancePaise") => rows.reduce((s, r) => s + r[key], 0);
  return {
    rows,
    totals: { grossPaise: sum("grossPaise"), deductionsPaise: sum("deductionsPaise"), netPaise: sum("netPaise"), paidPaise: sum("paidPaise"), balancePaise: sum("balancePaise") },
    drafts: rows.filter((r) => r.status === "draft").length,
  };
}

// ── Attendance register ──────────────────────────────────────────────────

export async function attendanceReport(month: string, now = new Date()) {
  await connectToDatabase();
  const { start, end } = monthBounds(month);
  const employees = await EmployeeModel.find({
    joiningDate: { $lte: end },
    $or: [{ exitDate: null }, { exitDate: { $exists: false } }, { exitDate: { $gte: start } }],
  })
    .select("employeeCode fullName department designation")
    .sort({ fullName: 1 })
    .lean();
  const summaries = await monthlyAttendanceSummaries(employees.map((e) => e._id), month, { now });
  const rows = employees.map((e) => ({
    id: e._id.toString(),
    employeeCode: e.employeeCode,
    fullName: e.fullName,
    department: e.department,
    designation: e.designation,
    summary: summaries.get(e._id.toString()) as AttendanceMonthSummary,
  }));
  return { month, rows: rows.filter((r) => r.summary) };
}

// ── Funding & loans ──────────────────────────────────────────────────────

export async function fundingReport(range?: DateRange) {
  await connectToDatabase();
  const docs = await FundingModel.find({
    status: { $ne: "cancelled" },
    ...(range ? { receivedAt: { $gte: range.from, $lte: range.to } } : {}),
  })
    .sort({ receivedAt: -1 })
    .lean();
  const loanIds = docs.map((d) => d.loan).filter(Boolean);
  const loans = loanIds.length ? await LoanModel.find({ _id: { $in: loanIds } }).select("outstandingPaise loanNumber").lean() : [];
  const loanById = new Map(loans.map((l) => [l._id.toString(), l]));
  const rows = docs.map((d) => {
    const type = d.type as FundingType;
    const loan = d.loan ? loanById.get(d.loan.toString()) : undefined;
    const liability = type === "business_loan" || Boolean(d.repayable);
    const outstandingPaise = type === "business_loan" ? (loan?.outstandingPaise ?? 0) : d.repayable ? d.amountPaise - (d.repaidPaise ?? 0) : 0;
    return {
      id: d._id.toString(),
      fundingNumber: d.fundingNumber,
      type,
      typeLabel: FUNDING_TYPE_LABELS[type],
      investorName: d.investorName,
      source: d.source,
      receivedAt: d.receivedAt.toISOString(),
      amountPaise: d.amountPaise,
      interestRateBps: d.interestRateBps ?? 0,
      classification: liability ? "Liability" : "Capital (equity)",
      repaidPaise: type === "business_loan" ? d.amountPaise - outstandingPaise : (d.repaidPaise ?? 0),
      outstandingPaise,
      status: d.status as FundingStatus,
      loanNumber: loan?.loanNumber ?? null,
    };
  });
  const byType = new Map<FundingType, number>();
  for (const r of rows) byType.set(r.type, (byType.get(r.type) ?? 0) + r.amountPaise);
  return {
    rows,
    byType: [...byType.entries()].map(([type, amountPaise]) => ({ type, label: FUNDING_TYPE_LABELS[type], amountPaise })),
    totalPaise: rows.reduce((s, r) => s + r.amountPaise, 0),
    capitalPaise: rows.filter((r) => r.classification !== "Liability").reduce((s, r) => s + r.amountPaise, 0),
    outstandingPaise: rows.reduce((s, r) => s + r.outstandingPaise, 0),
  };
}

export async function loanOutstandingReport(now = new Date()) {
  await connectToDatabase();
  const loans = await LoanModel.find({ status: { $ne: "cancelled" } }).sort({ status: 1, startDate: -1 }).lean();
  const counts = loans.length
    ? await LoanRepaymentModel.aggregate<{ _id: Types.ObjectId; count: number; last: Date }>([
        { $match: { loan: { $in: loans.map((l) => l._id) }, status: "recorded" } },
        { $group: { _id: "$loan", count: { $sum: 1 }, last: { $max: "$paidAt" } } },
      ])
    : [];
  const byLoan = new Map(counts.map((c) => [c._id.toString(), c]));
  const today = startOfDayIST(now);
  const rows = loans.map((l) => {
    const paid = byLoan.get(l._id.toString());
    const next = l.status === "active" ? l.schedule[paid?.count ?? 0] : undefined;
    return {
      id: l._id.toString(),
      loanNumber: l.loanNumber,
      lenderName: l.lenderName,
      principalPaise: l.principalPaise,
      interestRateBps: l.interestRateBps,
      tenureMonths: l.tenureMonths,
      emiPaise: l.emiPaise,
      startDate: l.startDate.toISOString(),
      principalRepaidPaise: l.principalRepaidPaise ?? 0,
      interestPaidPaise: l.interestPaidPaise ?? 0,
      outstandingPaise: l.outstandingPaise ?? 0,
      installmentsPaid: paid?.count ?? 0,
      lastPaymentAt: paid?.last?.toISOString() ?? null,
      nextDueDate: next?.dueDate.toISOString() ?? null,
      nextDueOverdue: Boolean(next && next.dueDate < today),
      status: l.status as LoanStatus,
    };
  });
  const active = rows.filter((r) => r.status === "active");
  return {
    rows,
    outstandingPaise: active.reduce((s, r) => s + r.outstandingPaise, 0),
    activeCount: active.length,
    monthlyEmiPaise: active.reduce((s, r) => s + r.emiPaise, 0),
    interestPaidPaise: rows.reduce((s, r) => s + r.interestPaidPaise, 0),
  };
}
