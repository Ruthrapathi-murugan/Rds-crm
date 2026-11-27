import { Types } from "mongoose";
import { beforeEach, describe, expect, it } from "vitest";
import { REPORT_PERMISSIONS, buildReportTable } from "@/app/api/accounts/reports/report-exports";
import { resolvePeriod, shiftAnchor, trendMonths } from "@/lib/accounts/period";
import { withTransaction } from "@/lib/mongodb";
import { hasAnyPermission, permissionsFor } from "@/lib/permissions";
import { parseDateInputIST, endOfDayIST } from "@/lib/utils/date";
import { invoiceFormSchema, paymentFormSchema } from "@/lib/validations/finance";
import { CompanySettingsModel } from "@/models/company-settings";
import { CustomerModel } from "@/models/customer";
import { FundingModel } from "@/models/funding";
import {
  balanceSheet,
  cashFlowStatement,
  classifyCounterAccount,
  fundingReport,
  generalLedger,
  journalRegister,
  monthlyByAccountType,
  profitAndLoss,
  trialBalance,
} from "@/services/accounts/financial-reports.service";
import { financialDashboard } from "@/services/accounts/accounts-dashboard.service";
import { gstSummary } from "@/services/accounts/gst.service";
import { postJournal, systemAccountId } from "@/services/accounts/ledger.service";
import { createMoneyAccountInSession, moneyAccountBalances } from "@/services/accounts/money-accounts";
import { exportTable } from "@/services/export.service";
import { createInvoice, issueInvoice } from "@/services/invoice.service";
import { recordPayment } from "@/services/payment.service";
import type { Role } from "@/lib/constants";
import { createTestUser, resetDatabase } from "./helpers";

const day = (key: string) => parseDateInputIST(key);
const FY = { from: day("2026-04-01"), to: endOfDayIST(day("2026-11-30")) };

describe("reporting periods (IST, Indian financial year)", () => {
  it("resolves day, week, month, quarter and year boundaries", () => {
    const week = resolvePeriod("week", "2026-11-27"); // a Friday
    expect([week.fromKey, week.toKey]).toEqual(["2026-11-23", "2026-11-29"]);
    expect(week.from.toISOString()).toBe("2026-11-22T18:30:00.000Z");
    expect(resolvePeriod("day", "2026-11-27").to.toISOString()).toBe("2026-11-27T18:29:59.999Z");
    expect(resolvePeriod("month", "2026-02-10")).toMatchObject({ fromKey: "2026-02-01", toKey: "2026-02-28" });
    expect(resolvePeriod("quarter", "2026-11-27")).toMatchObject({ fromKey: "2026-10-01", toKey: "2026-12-31" });
    const q4 = resolvePeriod("quarter", "2027-02-10");
    expect(q4).toMatchObject({ fromKey: "2027-01-01", toKey: "2027-03-31" });
    expect(q4.label).toContain("Q4 FY 2026-27");
    expect(resolvePeriod("quarter", "2026-04-01").label).toContain("Q1");
    expect(resolvePeriod("year", "2027-03-31")).toMatchObject({ fromKey: "2026-04-01", toKey: "2027-03-31", label: "FY 2026-27" });
    expect(resolvePeriod("month", "not-a-date").fromKey).toMatch(/^\d{4}-\d{2}-01$/);
  });

  it("moves between periods and builds trend windows", () => {
    expect(shiftAnchor("month", "2026-01-31", 1)).toBe("2026-02-28");
    expect(shiftAnchor("quarter", "2026-11-15", -1)).toBe("2026-08-15");
    expect(shiftAnchor("week", "2026-11-27", 1)).toBe("2026-12-04");
    expect(shiftAnchor("year", "2026-11-27", -1)).toBe("2025-11-27");
    expect(trendMonths(resolvePeriod("month", "2026-11-27"))).toEqual(["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]);
    const fy = trendMonths(resolvePeriod("year", "2026-11-27"));
    expect([fy[0], fy[11], fy.length]).toEqual(["2026-04", "2027-03", 12]);
  });
});

describe("report permissions", () => {
  const can = (role: Role, report: keyof typeof REPORT_PERMISSIONS) => hasAnyPermission({ permissions: permissionsFor(role) }, REPORT_PERMISSIONS[report]);

  it("keeps company financials away from staff and HR managers", () => {
    for (const report of ["pnl", "balance-sheet", "trial-balance", "cashflow", "ledger", "funding", "gst", "daily"] as const) {
      expect(can("staff", report)).toBe(false);
      expect(can("hr_manager", report)).toBe(false);
      expect(can("manager", report)).toBe(false);
      expect(can("accountant", report)).toBe(true);
      expect(can("admin", report)).toBe(true);
    }
    expect(can("staff", "salary")).toBe(false);
    expect(can("staff", "attendance")).toBe(false);
    expect(can("hr_manager", "salary")).toBe(true);
    expect(can("hr_manager", "attendance")).toBe(true);
  });

  it("classifies cash-flow activities by the counter account", () => {
    expect(classifyCounterAccount({ type: "income", key: "invoice_revenue" })).toBe("operating");
    expect(classifyCounterAccount({ type: "asset", key: "accounts_receivable" })).toBe("operating");
    expect(classifyCounterAccount({ type: "liability", key: "salary_payable" })).toBe("operating");
    expect(classifyCounterAccount({ type: "liability", key: "loans_payable" })).toBe("financing");
    expect(classifyCounterAccount({ type: "equity", key: "owner_capital" })).toBe("financing");
    expect(classifyCounterAccount({ type: "asset", key: null })).toBe("investing");
  });
});

describe("financial statements from the ledger", () => {
  beforeEach(resetDatabase);

  async function seed() {
    const admin = await createTestUser("admin");
    await CompanySettingsModel.create({
      key: "default",
      companyName: "Ruthra Digital Solutions",
      state: "Tamil Nadu",
      gstRegistered: true,
      gstin: "33ABCDE1234F1Z5",
      invoicePrefix: "RDS",
      quotationPrefix: "RDSQ",
      taxRates: [{ label: "GST 18%", rateBps: 1800 }],
    });
    const bank = await withTransaction((session) =>
      createMoneyAccountInSession(session, { name: "HDFC Current", type: "bank", openingBalancePaise: 100_000_00, openingDate: day("2026-04-01") }, admin),
    );
    const bankLedger = bank.ledgerAccount;
    const post = (date: string, type: Parameters<typeof postJournal>[1]["source"]["type"], lines: Parameters<typeof postJournal>[1]["lines"]) =>
      withTransaction((session) =>
        postJournal(session, { date: day(date), narration: `${type} test`, source: { type, id: new Types.ObjectId(), event: "test" }, lines, user: admin }),
      );
    const [ownerCapital, loans, rent, gstInput, consulting, salary, salaryPayable] = await Promise.all([
      systemAccountId("owner_capital"),
      systemAccountId("loans_payable"),
      systemAccountId("expense:office_rent"),
      systemAccountId("gst_input"),
      systemAccountId("income:consulting"),
      systemAccountId("salary_expense"),
      systemAccountId("salary_payable"),
    ]);
    await post("2026-05-02", "funding", [
      { account: bankLedger, debitPaise: 50_000_00 },
      { account: ownerCapital, creditPaise: 50_000_00 },
    ]);
    await post("2026-05-10", "funding", [
      { account: bankLedger, debitPaise: 200_000_00 },
      { account: loans, creditPaise: 200_000_00 },
    ]);
    await post("2026-06-05", "expense", [
      { account: rent, debitPaise: 10_000_00 },
      { account: gstInput, debitPaise: 1_800_00 },
      { account: bankLedger, creditPaise: 11_800_00 },
    ]);
    await post("2026-07-01", "income", [
      { account: bankLedger, debitPaise: 5_000_00 },
      { account: consulting, creditPaise: 5_000_00 },
    ]);
    await post("2026-07-31", "payslip", [
      { account: salary, debitPaise: 20_000_00 },
      { account: salaryPayable, creditPaise: 20_000_00 },
    ]);
    await post("2026-08-01", "payslip", [
      { account: salaryPayable, debitPaise: 20_000_00 },
      { account: bankLedger, creditPaise: 20_000_00 },
    ]);
    const customer = await CustomerModel.create({ customerNumber: "CU-1", name: "Walk-in Client", phone: "9876543210", state: "Tamil Nadu", createdBy: admin.id });
    const draft = await createInvoice(
      admin,
      invoiceFormSchema.parse({
        customer: customer._id.toString(),
        taxMode: "intra_state",
        issueDate: "2026-10-05",
        dueDate: "2026-10-20",
        items: [{ description: "Website", quantity: "1", unitPrice: "50000", discount: "", taxRate: "18" }],
      }),
    );
    const invoice = await issueInvoice(admin, draft.id);
    await recordPayment(admin, paymentFormSchema.parse({ invoice: invoice.id, paidAt: "2026-10-10", amount: "20000", method: "bank_transfer", idempotencyKey: "report-pay-0001" }));
    await FundingModel.create({
      fundingNumber: "FND-00001",
      type: "owner_investment",
      source: "Personal savings",
      investorName: "Owner",
      amountPaise: 50_000_00,
      receivedAt: day("2026-05-02"),
      account: bank._id,
      method: "bank_transfer",
      createdBy: admin.id,
    });
    return { admin, bank };
  }

  it("produces a balanced trial balance, P&L and balance sheet", async () => {
    await seed();
    const tb = await trialBalance(FY.to);
    expect(tb.balanced).toBe(true);
    expect(tb.debitPaise).toBeGreaterThan(0);

    const pl = await profitAndLoss(FY);
    expect(pl.incomePaise).toBe(55_000_00); // invoice revenue 50,000 + consulting 5,000
    expect(pl.expensePaise).toBe(30_000_00); // rent 10,000 + salary 20,000
    expect(pl.netProfitPaise).toBe(pl.incomePaise - pl.expensePaise);
    // Funding and loans are never income.
    expect(pl.income.map((r) => r.key)).not.toContain("owner_capital");
    expect(pl.income.map((r) => r.key)).not.toContain("loans_payable");

    const bs = await balanceSheet(FY.to);
    expect(bs.balanced).toBe(true);
    expect(bs.currentEarningsPaise).toBe(25_000_00);
    expect(bs.equity.find((r) => r.key === "owner_capital")?.amountPaise).toBe(50_000_00);
    expect(bs.liabilities.find((r) => r.key === "loans_payable")?.amountPaise).toBe(200_000_00);
    expect(bs.liabilities.find((r) => r.key === "gst_output_cgst")?.amountPaise).toBe(4_500_00);
    expect(bs.assets.find((r) => r.key === "accounts_receivable")?.amountPaise).toBe(39_000_00);
  });

  it("reconciles the cash flow statement and ledger to bank balances", async () => {
    const { bank } = await seed();
    const cf = await cashFlowStatement(FY);
    const balances = await moneyAccountBalances();
    const total = balances.reduce((s, b) => s + b.balancePaise, 0);
    expect(cf.reconciled).toBe(true);
    expect(cf.closingPaise).toBe(total);
    expect(cf.openingPaise).toBe(0);
    const section = (name: string) => cf.sections.find((s) => s.section === name)!.totalPaise;
    expect(section("opening")).toBe(100_000_00);
    expect(section("financing")).toBe(250_000_00);
    expect(section("operating")).toBe(5_000_00 - 11_800_00 - 20_000_00 + 20_000_00);

    const ledger = await generalLedger(bank.ledgerAccount.toString(), FY);
    expect(ledger?.closingPaise).toBe(balances.find((b) => b.id === bank._id.toString())?.balancePaise);
    expect(ledger?.lines.at(-1)?.balancePaise).toBe(ledger?.closingPaise);

    const register = await journalRegister(FY);
    expect(register.entries.every((e) => e.lines.reduce((s, l) => s + l.debitPaise - l.creditPaise, 0) === 0)).toBe(true);

    const income = await monthlyByAccountType("income", FY);
    expect(income.totalPaise).toBe(55_000_00);
    expect(income.months.map((m) => m.key)).toContain("2026-07");
  });

  it("summarises GST from the ledger and invoices, and keeps funding out of income", async () => {
    await seed();
    const gst = await gstSummary(FY);
    expect(gst.totals).toMatchObject({ cgstPaise: 4_500_00, sgstPaise: 4_500_00, igstPaise: 0, outputPaise: 9_000_00, inputPaise: 1_800_00, netPayablePaise: 7_200_00 });
    expect(gst.unpostedOutputPaise).toBe(0);
    expect(gst.byRate).toEqual([expect.objectContaining({ supply: "b2c", rateBps: 1800, taxablePaise: 50_000_00 })]);
    expect(gst.monthly.find((m) => m.month === "2026-10")?.outputPaise).toBe(9_000_00);

    const funding = await fundingReport(FY);
    expect(funding.rows[0]).toMatchObject({ classification: "Capital (equity)", outstandingPaise: 0 });
    expect(funding.capitalPaise).toBe(50_000_00);

    const dashboard = await financialDashboard(resolvePeriod("year", "2026-11-27"));
    expect(dashboard.cards.incomePaise).toBe(55_000_00);
    expect(dashboard.cards.fundingPaise).toBe(50_000_00);
    expect(dashboard.cards.pendingClientPaise).toBe(39_000_00);
    expect(dashboard.cards.bankBalancePaise).toBe(100_000_00 + 250_000_00 + 5_000_00 - 11_800_00 - 20_000_00 + 20_000_00);
    expect(dashboard.trend).toHaveLength(12);
  });

  it("exports reports to CSV and Excel", async () => {
    await seed();
    const params = { from: FY.from, to: FY.to, fromKey: "2026-04-01", toKey: "2026-11-30", month: "2026-11" };
    const table = await buildReportTable("pnl", params);
    expect(table?.title).toBe("Profit & Loss Statement");
    const csv = await (await exportTable("csv", table!)).text();
    expect(csv).toContain("Net profit");
    expect(csv).toContain("25000.00");
    const xlsx = await exportTable("xlsx", table!);
    expect(xlsx.headers.get("Content-Type")).toContain("spreadsheetml");
    expect(Buffer.from(await xlsx.arrayBuffer()).subarray(0, 2).toString()).toBe("PK");
    expect(await buildReportTable("ledger", params)).toBeNull(); // needs an account
  });
});
