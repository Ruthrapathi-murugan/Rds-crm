import { beforeEach, describe, expect, it } from "vitest";
import { buildLoanSchedule, reducingBalanceEmi } from "@/lib/accounting/loan-schedule";
import { ConflictError, ForbiddenError } from "@/lib/errors";
import { withTransaction } from "@/lib/mongodb";
import { hasPermission } from "@/lib/permissions";
import { expenseFormSchema, payExpenseSchema } from "@/lib/validations/expense";
import { fundingFormSchema, fundingRepaymentSchema } from "@/lib/validations/funding";
import { incomeFormSchema, markIncomeReceivedSchema } from "@/lib/validations/income";
import { loanFormSchema, loanRepaymentSchema } from "@/lib/validations/loan";
import { AccountsSettingsModel } from "@/models/accounts-settings";
import { CustomerModel } from "@/models/customer";
import { FundingModel } from "@/models/funding";
import { JournalEntryModel } from "@/models/journal-entry";
import { LedgerAccountModel } from "@/models/ledger-account";
import { cancelExpense, createExpense, payExpense, reviewExpense } from "@/services/accounts/expense.service";
import { addFundingRepayment, cancelFunding, createFunding, fundingSummary, getFunding } from "@/services/accounts/funding.service";
import { cancelIncome, createIncome, markIncomeReceived, updateIncome } from "@/services/accounts/income.service";
import { systemAccountId } from "@/services/accounts/ledger.service";
import { cancelLoan, createLoan, getLoan, recordLoanRepayment, voidLoanRepayment } from "@/services/accounts/loan.service";
import { createMoneyAccountInSession, ledgerAccountBalances, moneyAccountBalances } from "@/services/accounts/money-accounts";
import { createTestUser, resetDatabase } from "./helpers";

describe("loan schedule", () => {
  it("reducing balance: standard EMI and principal sums exactly to the loan", () => {
    // ₹5,00,000 at 12% for 24 months → EMI ₹23,536.74
    expect(reducingBalanceEmi(5_00_000_00, 1200, 24)).toBe(23_536_74);
    const s = buildLoanSchedule({ principalPaise: 5_00_000_00, annualRateBps: 1200, tenureMonths: 24, method: "reducing_balance", firstEmiKey: "2026-01-31" });
    expect(s.rows).toHaveLength(24);
    expect(s.rows.reduce((t, r) => t + r.principalPaise, 0)).toBe(5_00_000_00);
    expect(s.rows.at(-1)!.closingPaise).toBe(0);
    expect(s.rows[0].interestPaise).toBe(5_000_00);
    expect(s.rows[1].dueKey).toBe("2026-02-28"); // month-end clamping
    expect(s.rows[2].dueKey).toBe("2026-03-31");
    for (const r of s.rows) expect(Number.isSafeInteger(r.interestPaise)).toBe(true);
    expect(Math.abs(s.rows.at(-1)!.emiPaise - s.emiPaise)).toBeLessThan(100);
  });

  it("flat: interest spread evenly, totals exact, odd amounts absorbed by the last instalment", () => {
    const s = buildLoanSchedule({ principalPaise: 1_00_001_01, annualRateBps: 1050, tenureMonths: 7, method: "flat", firstEmiKey: "2026-05-10" });
    expect(s.rows.reduce((t, r) => t + r.principalPaise, 0)).toBe(1_00_001_01);
    expect(s.rows.reduce((t, r) => t + r.interestPaise, 0)).toBe(s.totalInterestPaise);
    expect(s.totalInterestPaise).toBe(Math.round((1_00_001_01 * 1050 * 7) / 120_000));
  });

  it("zero-interest loans repay principal only", () => {
    const s = buildLoanSchedule({ principalPaise: 1_000_00, annualRateBps: 0, tenureMonths: 3, method: "reducing_balance", firstEmiKey: "2026-01-01" });
    expect(s.rows.map((r) => r.principalPaise)).toEqual([333_34, 333_34, 333_32]);
    expect(s.totalInterestPaise).toBe(0);
  });
});

describe("permissions", () => {
  it("keeps finance away from staff and HR, and approval away from accountants", async () => {
    await resetDatabase();
    const staff = await createTestUser("staff");
    const hr = await createTestUser("hr_manager");
    const accountant = await createTestUser("accountant");
    for (const u of [staff, hr]) {
      expect(hasPermission(u, "accounts:read")).toBe(false);
      expect(hasPermission(u, "accounts:write")).toBe(false);
    }
    expect(hasPermission(accountant, "accounts:write")).toBe(true);
    expect(hasPermission(accountant, "expenses:approve")).toBe(false);
  });
});

describe("income, expenses, funding and loans", () => {
  beforeEach(resetDatabase);

  const balance = async (key: string) => {
    const [row] = await ledgerAccountBalances([await systemAccountId(key)]);
    return (row?.creditPaise ?? 0) - (row?.debitPaise ?? 0);
  };
  const bankBalance = async () => (await moneyAccountBalances()).find((a) => a.type === "bank")?.balancePaise ?? 0;
  const cashBalance = async () => (await moneyAccountBalances()).find((a) => a.type === "cash")?.balancePaise ?? 0;
  const allEntriesBalance = async () => {
    for (const e of await JournalEntryModel.find().lean()) {
      expect(e.lines.reduce((t, l) => t + (l.debitPaise ?? 0), 0)).toBe(e.lines.reduce((t, l) => t + (l.creditPaise ?? 0), 0));
    }
  };

  async function customer(adminId: string) {
    return CustomerModel.create({ customerNumber: "CU-1", name: "Owner", businessName: "Sea View Hotel", phone: "9876543210", createdBy: adminId });
  }

  it("income: received posts, pending waits, cancel reverses, posted figures are locked", async () => {
    const admin = await createTestUser("admin");
    const c = await customer(admin.id);
    const received = await createIncome(
      admin,
      incomeFormSchema.parse({ category: "seo_services", customer: c.id, amount: "15000", date: "2026-11-02", method: "upi", status: "received" }),
    );
    expect(await balance("income:seo_services")).toBe(15_000_00);
    expect(await bankBalance()).toBe(15_000_00);

    const pending = await createIncome(
      admin,
      incomeFormSchema.parse({ category: "consulting", clientName: "Walk-in client", amount: "5000", date: "2026-11-03", method: "cash", status: "pending" }),
    );
    expect(await balance("income:consulting")).toBe(0);
    await markIncomeReceived(admin, pending.id, markIncomeReceivedSchema.parse({ date: "2026-11-04", method: "cash" }));
    expect(await balance("income:consulting")).toBe(5_000_00);
    expect(await cashBalance()).toBe(5_000_00);
    await expect(markIncomeReceived(admin, pending.id, markIncomeReceivedSchema.parse({ date: "2026-11-04", method: "cash" }))).rejects.toThrow(ConflictError);

    await expect(
      updateIncome(admin, received.id, incomeFormSchema.parse({ category: "seo_services", customer: c.id, amount: "16000", date: "2026-11-02", method: "upi", status: "received" })),
    ).rejects.toThrow(/cancel it/);
    await updateIncome(
      admin,
      received.id,
      incomeFormSchema.parse({ category: "seo_services", customer: c.id, amount: "15000", date: "2026-11-02", method: "upi", status: "received", remarks: "Nov retainer" }),
    );

    await cancelIncome(admin, received.id, "Entered twice");
    expect(await balance("income:seo_services")).toBe(0);
    expect(await bankBalance()).toBe(0);
    expect(() => incomeFormSchema.parse({ category: "consulting", amount: "1", date: "2026-11-03", method: "cash", status: "pending" })).toThrow(
      /client name/,
    );
    await allEntriesBalance();
  });

  it("expenses: approval rules, GST input on payment, cash cannot go negative, cancel reverses", async () => {
    const admin = await createTestUser("admin");
    const accountant = await createTestUser("accountant");
    const input = (amount: string, extra: Record<string, unknown> = {}) =>
      expenseFormSchema.parse({ category: "internet", description: "Broadband", vendorName: "ACT", expenseDate: "2026-11-05", amount, gst: "180", ...extra });

    const byAccountant = await createExpense(accountant, input("1000"));
    expect(byAccountant.status).toBe("pending_approval");
    await expect(reviewExpense(accountant, byAccountant.id, "approve", "")).rejects.toThrow(ForbiddenError);
    await expect(createExpense(accountant, input("1000", { payNow: true, paidAt: "2026-11-05", method: "upi" }))).rejects.toThrow(ForbiddenError);
    await expect(payExpense(accountant, byAccountant.id, payExpenseSchema.parse({ paidAt: "2026-11-06", method: "upi" }))).rejects.toThrow(/approved/);

    // Auto-approval limit
    await AccountsSettingsModel.updateOne({ key: "default" }, { $set: { "accounting.expenseAutoApproveLimitPaise": 2_000_00 } }, { upsert: true });
    expect((await createExpense(accountant, input("500"))).status).toBe("approved");
    expect((await createExpense(accountant, input("5000"))).status).toBe("pending_approval");

    await reviewExpense(admin, byAccountant.id, "approve", "OK");
    // Fund the bank, then pay by bank transfer.
    await withTransaction((session) =>
      createMoneyAccountInSession(session, { name: "HDFC Current", type: "bank", openingBalancePaise: 10_000_00, openingDate: new Date("2026-10-01") }, admin),
    );
    const [bank] = await moneyAccountBalances();
    await payExpense(accountant, byAccountant.id, payExpenseSchema.parse({ paidAt: "2026-11-06", method: "bank_transfer", account: bank.id }));
    const expenseAccount = await LedgerAccountModel.findOne({ key: "expense:internet" }).lean();
    const [exp] = await ledgerAccountBalances([expenseAccount!._id]);
    expect(exp.debitPaise).toBe(1_000_00);
    const [gst] = await ledgerAccountBalances([await systemAccountId("gst_input")]);
    expect(gst.debitPaise).toBe(180_00);
    expect((await moneyAccountBalances()).find((a) => a.id === bank.id)?.balancePaise).toBe(10_000_00 - 1_180_00);

    // Cash with no money in it cannot pay.
    const cashExpense = await createExpense(admin, input("100"));
    await expect(payExpense(admin, cashExpense.id, payExpenseSchema.parse({ paidAt: "2026-11-06", method: "cash" }))).rejects.toThrow(/available/);

    await cancelExpense(admin, byAccountant.id, "Duplicate bill");
    expect((await moneyAccountBalances()).find((a) => a.id === bank.id)?.balancePaise).toBe(10_000_00);
    await allEntriesBalance();
  });

  it("funding: capital never touches income, repayable funding tracks outstanding", async () => {
    const admin = await createTestUser("admin");
    await createFunding(admin, fundingFormSchema.parse({ type: "owner_investment", source: "Savings", investorName: "Ruthra", amount: "200000", receivedAt: "2026-10-01", method: "bank_transfer" }));
    const borrowed = await createFunding(
      admin,
      fundingFormSchema.parse({ type: "business_funding", source: "Friend", investorName: "Arun", amount: "50000", receivedAt: "2026-10-02", method: "bank_transfer", repayable: true, interestRate: "6" }),
    );
    expect(await balance("owner_capital")).toBe(2_00_000_00);
    expect(await balance("other_borrowings")).toBe(50_000_00);
    const incomeAccounts = await LedgerAccountModel.find({ type: "income" }).select("_id").lean();
    expect((await ledgerAccountBalances(incomeAccounts.map((a) => a._id))).every((r) => r.creditPaise === 0)).toBe(true);

    expect(() => fundingFormSchema.parse({ type: "owner_investment", source: "x", investorName: "y", amount: "1", receivedAt: "2026-10-01", method: "upi", repayable: true })).toThrow();
    expect(() => fundingFormSchema.parse({ type: "business_loan", source: "x", investorName: "y", amount: "1", receivedAt: "2026-10-01", method: "upi" })).toThrow();

    await addFundingRepayment(admin, borrowed.id, fundingRepaymentSchema.parse({ date: "2026-11-01", amount: "20000", method: "bank_transfer" }));
    expect((await getFunding(admin, borrowed.id))?.outstandingPaise).toBe(30_000_00);
    expect(await balance("other_borrowings")).toBe(30_000_00);
    await expect(addFundingRepayment(admin, borrowed.id, fundingRepaymentSchema.parse({ date: "2026-11-01", amount: "40000", method: "bank_transfer" }))).rejects.toThrow(/outstanding/);
    await addFundingRepayment(admin, borrowed.id, fundingRepaymentSchema.parse({ date: "2026-11-02", amount: "30000", method: "bank_transfer" }));
    expect((await getFunding(admin, borrowed.id))?.status).toBe("repaid");
    await expect(cancelFunding(admin, borrowed.id, "x")).rejects.toThrow(ConflictError);

    const summary = await fundingSummary();
    expect(summary).toMatchObject({ totalPaise: 2_50_000_00, capitalPaise: 2_00_000_00, borrowedPaise: 50_000_00, outstandingPaise: 0 });
    await allEntriesBalance();
  });

  it("loans: create posts loans payable, repayments split principal/interest, auto-close and void reopen", async () => {
    const admin = await createTestUser("admin");
    const loan = await createLoan(
      admin,
      loanFormSchema.parse({
        lenderName: "SBI",
        principal: "300000",
        interestRate: "12",
        interestMethod: "reducing_balance",
        tenureMonths: "3",
        startDate: "2026-08-01",
        firstEmiDate: "2026-09-01",
        method: "bank_transfer",
      }),
    );
    expect(await balance("loans_payable")).toBe(3_00_000_00);
    expect(await bankBalance()).toBe(3_00_000_00);
    const funding = await FundingModel.findOne({ loan: loan.id }).lean();
    expect(funding).toMatchObject({ type: "business_loan", repayable: true, amountPaise: 3_00_000_00 });

    const detail = (await getLoan(admin, loan.id))!;
    expect(detail.schedule).toHaveLength(3);
    const repayIds: string[] = [];
    for (const row of detail.schedule) {
      const r = await recordLoanRepayment(
        admin,
        loan.id,
        loanRepaymentSchema.parse({
          installment: String(row.installment),
          paidAt: "2026-11-01",
          principal: (row.principalPaise / 100).toFixed(2),
          interest: (row.interestPaise / 100).toFixed(2),
          method: "bank_transfer",
        }),
      );
      repayIds.push(r.id);
    }
    const closed = (await getLoan(admin, loan.id))!;
    expect(closed.status).toBe("closed");
    expect(closed.outstandingPaise).toBe(0);
    expect(await balance("loans_payable")).toBe(0);
    const interest = -(await balance("interest_expense"));
    expect(interest).toBe(detail.totalInterestPaise);
    expect((await FundingModel.findById(funding!._id).lean())?.status).toBe("repaid");

    await expect(
      recordLoanRepayment(admin, loan.id, loanRepaymentSchema.parse({ paidAt: "2026-11-01", principal: "1", interest: "0", method: "upi" })),
    ).rejects.toThrow(/active/);

    await voidLoanRepayment(admin, loan.id, repayIds[2], "Bounced");
    const reopened = (await getLoan(admin, loan.id))!;
    expect(reopened.status).toBe("active");
    expect(reopened.outstandingPaise).toBe(detail.schedule[2].principalPaise);
    expect(await balance("loans_payable")).toBe(detail.schedule[2].principalPaise);
    // Principal cannot exceed what is outstanding.
    await expect(
      recordLoanRepayment(admin, loan.id, loanRepaymentSchema.parse({ paidAt: "2026-11-01", principal: "999999", interest: "0", method: "upi" })),
    ).rejects.toThrow(/outstanding/);
    await expect(cancelLoan(admin, loan.id, "x")).rejects.toThrow(/Void/);
    await allEntriesBalance();
  });
});
