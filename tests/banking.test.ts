import { beforeEach, describe, expect, it } from "vitest";
import { hasAnyPermission, hasPermission } from "@/lib/permissions";
import { accountingSettingsSchema, hrSettingsSchema } from "@/lib/validations/accounts-settings";
import { bankTransactionFormSchema, moneyAccountFormSchema, reconcileSchema } from "@/lib/validations/banking";
import { manualJournalSchema } from "@/lib/validations/journal";
import { AccountsSettingsModel } from "@/models/accounts-settings";
import { JournalEntryModel } from "@/models/journal-entry";
import { updateAccountingSettings, updateHrSettings } from "@/services/accounts/accounts-settings.service";
import {
  createBankTransaction,
  createMoneyAccount,
  finishReconciliation,
  getMoneyAccount,
  listMoneyAccounts,
  moneyAccountLedger,
  reconciliationData,
  setMoneyAccountActive,
  voidBankTransaction,
} from "@/services/accounts/banking.service";
import { createLedgerAccount, createManualJournal, getJournal, listLedgerAccounts, reverseManualJournal, setLedgerAccountActive } from "@/services/accounts/journal.service";
import { systemAccountId } from "@/services/accounts/ledger.service";
import { getAccountsSettings } from "@/services/accounts/settings.service";
import { createTestUser, resetDatabase } from "./helpers";

beforeEach(resetDatabase);

const account = (overrides: Record<string, unknown> = {}) =>
  moneyAccountFormSchema.parse({
    name: "HDFC Current",
    type: "bank",
    bankName: "HDFC Bank",
    accountNumber: "50200012345678",
    ifsc: "HDFC0001234",
    openingBalance: "10000",
    openingDate: "2026-10-01",
    ...overrides,
  });

const txn = (overrides: Record<string, unknown>) =>
  bankTransactionFormSchema.parse({ date: "2026-10-10", description: "Test", amount: "1000", ...overrides });

async function balanceOf(id: string) {
  return (await getMoneyAccount(id))!.balancePaise;
}

describe("bank and cash accounts", () => {
  it("posts the opening balance and makes the first account of each type the default", async () => {
    const admin = await createTestUser("admin");
    const { id } = await createMoneyAccount(admin, account());
    expect(await balanceOf(id)).toBe(10_000_00);
    const opening = await JournalEntryModel.findOne({ "source.type": "opening_balance" }).lean();
    expect(opening?.totalPaise).toBe(10_000_00);
    const equity = await systemAccountId("opening_balance_equity");
    expect(opening?.lines.find((l) => l.account.equals(equity))?.creditPaise).toBe(10_000_00);

    const cash = await createMoneyAccount(admin, account({ name: "Office cash", type: "cash", bankName: "", openingBalance: "500" }));
    const settings = await getAccountsSettings();
    expect(settings.accounting.defaultBankAccountId).toBe(id);
    expect(settings.accounting.defaultCashAccountId).toBe(cash.id);
    const rows = await listMoneyAccounts();
    expect(rows.filter((r) => r.isDefault)).toHaveLength(2);
  });

  it("requires a bank name for bank accounts and validates the IFSC", () => {
    expect(() => account({ bankName: "" })).toThrow();
    expect(() => account({ ifsc: "BAD" })).toThrow();
    expect(() => account({ type: "cash", bankName: "" })).not.toThrow();
  });

  it("records deposits, withdrawals and transfers with balanced entries", async () => {
    const admin = await createTestUser("accountant");
    const bank = await createMoneyAccount(admin, account());
    const cash = await createMoneyAccount(admin, account({ name: "Cash box", type: "cash", bankName: "", openingBalance: "0" }));
    const capital = (await systemAccountId("owner_capital")).toString();
    const charges = (await systemAccountId("bank_charges")).toString();

    await createBankTransaction(admin, txn({ type: "deposit", account: bank.id, counterAccount: capital, amount: "5000" }));
    await createBankTransaction(admin, txn({ type: "withdrawal", account: bank.id, counterAccount: charges, amount: "250" }));
    await createBankTransaction(admin, txn({ type: "transfer", account: bank.id, toAccount: cash.id, amount: "2000" }));

    expect(await balanceOf(bank.id)).toBe(10_000_00 + 5_000_00 - 250_00 - 2_000_00);
    expect(await balanceOf(cash.id)).toBe(2_000_00);

    const ledger = await moneyAccountLedger(bank.id, { from: new Date("2026-10-05T00:00:00+05:30"), to: new Date("2026-10-31T23:59:59+05:30") });
    expect(ledger.openingPaise).toBe(10_000_00);
    expect(ledger.lines).toHaveLength(3);
    expect(ledger.lines[0].balancePaise).toBe(ledger.closingPaise); // newest first
    expect(ledger.closingPaise).toBe(12_750_00);

    for (const e of await JournalEntryModel.find().lean()) {
      expect(e.lines.reduce((t, l) => t + (l.debitPaise ?? 0) - (l.creditPaise ?? 0), 0)).toBe(0);
    }
  });

  it("refuses to take cash below zero and rejects a bank account as counter account", async () => {
    const admin = await createTestUser("admin");
    const bank = await createMoneyAccount(admin, account());
    const cash = await createMoneyAccount(admin, account({ name: "Cash box", type: "cash", bankName: "", openingBalance: "100" }));
    const drawings = (await systemAccountId("owner_drawings")).toString();
    await expect(createBankTransaction(admin, txn({ type: "withdrawal", account: cash.id, counterAccount: drawings, amount: "150" }))).rejects.toThrow(
      /available/,
    );
    await expect(createBankTransaction(admin, txn({ type: "transfer", account: cash.id, toAccount: bank.id, amount: "101" }))).rejects.toThrow(/available/);
    const bankLedger = (await getMoneyAccount(bank.id))!.ledgerAccountId;
    await expect(createBankTransaction(admin, txn({ type: "deposit", account: cash.id, counterAccount: bankLedger }))).rejects.toThrow();
    expect(() => txn({ type: "transfer", account: bank.id, toAccount: bank.id })).toThrow();
    expect(() => txn({ type: "deposit", account: bank.id })).toThrow();
  });

  it("voids with a reversing entry and blocks voids that would overdraw cash", async () => {
    const admin = await createTestUser("admin");
    const cash = await createMoneyAccount(admin, account({ name: "Cash box", type: "cash", bankName: "", openingBalance: "0" }));
    const capital = (await systemAccountId("owner_capital")).toString();
    const drawings = (await systemAccountId("owner_drawings")).toString();
    const deposit = await createBankTransaction(admin, txn({ type: "deposit", account: cash.id, counterAccount: capital, amount: "1000" }));
    const spend = await createBankTransaction(admin, txn({ type: "withdrawal", account: cash.id, counterAccount: drawings, amount: "800" }));
    await expect(voidBankTransaction(admin, deposit.id, "Entered twice")).rejects.toThrow(/available/);
    await voidBankTransaction(admin, spend.id, "Wrong amount");
    expect(await balanceOf(cash.id)).toBe(1_000_00);
    await expect(voidBankTransaction(admin, spend.id, "Again")).rejects.toThrow(/already voided/);
    expect(await JournalEntryModel.countDocuments({ "source.event": "posted:reversal" })).toBe(1);
  });

  it("only deactivates empty, non-default accounts", async () => {
    const admin = await createTestUser("admin");
    const bank = await createMoneyAccount(admin, account({ openingBalance: "0" }));
    const second = await createMoneyAccount(admin, account({ name: "SBI", bankName: "SBI", openingBalance: "100" }));
    await expect(setMoneyAccountActive(admin, bank.id, false)).rejects.toThrow(/default/);
    await expect(setMoneyAccountActive(admin, second.id, false)).rejects.toThrow(/still holds/);
  });
});

describe("bank reconciliation", () => {
  it("clears ticked lines only when they match the statement balance", async () => {
    const admin = await createTestUser("admin");
    const bank = await createMoneyAccount(admin, account());
    const charges = (await systemAccountId("bank_charges")).toString();
    await createBankTransaction(admin, txn({ type: "withdrawal", account: bank.id, counterAccount: charges, amount: "100", date: "2026-10-05" }));
    await createBankTransaction(admin, txn({ type: "withdrawal", account: bank.id, counterAccount: charges, amount: "40", date: "2026-10-20" }));

    const statementDate = new Date("2026-10-10T00:00:00+05:30");
    const data = await reconciliationData(bank.id, statementDate);
    expect(data.clearedBalancePaise).toBe(0);
    expect(data.lines).toHaveLength(2); // opening + 5 Oct withdrawal (20 Oct is after the statement)
    const lines = data.lines.map((l) => ({ entry: l.entryId, line: l.lineId }));

    await expect(
      finishReconciliation(admin, bank.id, reconcileSchema.parse({ statementDate: "2026-10-10", statementBalance: "9950", lines })),
    ).rejects.toThrow(/does not match/);
    await finishReconciliation(admin, bank.id, reconcileSchema.parse({ statementDate: "2026-10-10", statementBalance: "9900", lines }));

    const after = await reconciliationData(bank.id, new Date("2026-10-31T00:00:00+05:30"));
    expect(after.clearedBalancePaise).toBe(9_900_00);
    expect(after.lines).toHaveLength(1);
    expect((await getMoneyAccount(bank.id))?.lastReconciledBalancePaise).toBe(9_900_00);
    // Lines cannot be reconciled twice.
    await expect(
      finishReconciliation(admin, bank.id, reconcileSchema.parse({ statementDate: "2026-10-10", statementBalance: "9900", lines })),
    ).rejects.toThrow(/already reconciled/);
  });

  it("accepts a negative statement balance", () => {
    expect(reconcileSchema.parse({ statementDate: "2026-10-10", statementBalance: "-500.50", lines: [] }).statementBalance).toBe(-500_50);
  });
});

describe("journals and chart of accounts", () => {
  it("validates manual journals and posts/reverses them", async () => {
    const admin = await createTestUser("accountant");
    const rent = (await systemAccountId("expense:office_rent")).toString();
    const capital = (await systemAccountId("owner_capital")).toString();
    expect(() =>
      manualJournalSchema.parse({ date: "2026-10-01", narration: "x", lines: [{ account: rent, debit: "100" }, { account: capital, credit: "90" }] }),
    ).toThrow(/equal/);
    expect(() =>
      manualJournalSchema.parse({ date: "2026-10-01", narration: "x", lines: [{ account: rent, debit: "100", credit: "100" }, { account: capital }] }),
    ).toThrow();

    const posted = await createManualJournal(
      admin,
      manualJournalSchema.parse({
        date: "2026-10-01",
        narration: "Rent paid personally by owner",
        lines: [
          { account: rent, debit: "15000" },
          { account: capital, credit: "15000" },
        ],
      }),
    );
    expect(posted.totalPaise).toBe(15_000_00);
    const detail = await getJournal(posted.id);
    expect(detail?.canReverse).toBe(true);

    const reversal = await reverseManualJournal(admin, posted.id, "Posted to the wrong month");
    const after = await getJournal(posted.id);
    expect(after?.reversedBy?.id).toBe(reversal.id);
    expect((await getJournal(reversal.id))?.canReverse).toBe(false);
    await expect(reverseManualJournal(admin, posted.id, "Again")).rejects.toThrow(/already been reversed/);
    const chart = await listLedgerAccounts();
    expect(chart.find((a) => a.id === rent)?.balancePaise).toBe(0);
  });

  it("refuses to reverse automatic entries manually", async () => {
    const admin = await createTestUser("admin");
    await createMoneyAccount(admin, account());
    const opening = await JournalEntryModel.findOne({ "source.type": "opening_balance" }).lean();
    await expect(reverseManualJournal(admin, opening!._id.toString(), "x")).rejects.toThrow(/Automatic entries/);
  });

  it("manages custom accounts but protects system accounts", async () => {
    const admin = await createTestUser("admin");
    const { id } = await createLedgerAccount(admin, { code: "1500", name: "Computers", type: "asset", description: "" });
    await expect(createLedgerAccount(admin, { code: "1500", name: "Dup", type: "asset", description: "" })).rejects.toThrow(/already in use/);
    const capital = (await systemAccountId("owner_capital")).toString();
    await expect(setLedgerAccountActive(admin, capital, false)).rejects.toThrow(/System accounts/);
    await createManualJournal(
      admin,
      manualJournalSchema.parse({ date: "2026-10-01", narration: "Laptop", lines: [{ account: id, debit: "50000" }, { account: capital, credit: "50000" }] }),
    );
    await expect(setLedgerAccountActive(admin, id, false)).rejects.toThrow(/balance/);
  });
});

describe("accounts & HR settings", () => {
  const hr = (overrides: Record<string, unknown> = {}) => ({
    workdayStart: "09:30",
    workdayEnd: "18:30",
    graceMinutes: "10",
    fullDayMinutes: "480",
    halfDayMinutes: "240",
    weeklyOffDays: [0, 6],
    overtimeEnabled: true,
    overtimeThresholdMinutes: "30",
    overtimeRate: "1.5",
    casualLeaveQuota: "12",
    sickLeaveQuota: "6",
    paidLeaveQuota: "12",
    leaveYearStartMonth: "4",
    allowSelfCheckIn: true,
    holidays: [{ date: "2026-01-26", name: "Republic Day" }],
    ...overrides,
  });

  it("validates and saves HR rules", async () => {
    const admin = await createTestUser("admin");
    expect(() => hrSettingsSchema.parse(hr({ workdayEnd: "09:00" }))).toThrow();
    expect(() => hrSettingsSchema.parse(hr({ halfDayMinutes: "500" }))).toThrow();
    expect(() => hrSettingsSchema.parse(hr({ weeklyOffDays: [0, 1, 2, 3, 4, 5, 6] }))).toThrow();
    expect(() => hrSettingsSchema.parse(hr({ holidays: [{ date: "2026-01-26", name: "A" }, { date: "2026-01-26", name: "B" }] }))).toThrow();
    await updateHrSettings(admin, hrSettingsSchema.parse(hr()));
    const settings = await getAccountsSettings();
    expect(settings.hr).toMatchObject({ weeklyOffDays: [0, 6], overtimeRateBps: 15_000, leaveYearStartMonth: 4 });
    expect(settings.hr.holidays).toEqual([{ date: "2026-01-26", name: "Republic Day" }]);
  });

  it("checks default accounts are of the right type", async () => {
    const admin = await createTestUser("admin");
    const bank = await createMoneyAccount(admin, account());
    await expect(
      updateAccountingSettings(admin, accountingSettingsSchema.parse({ defaultCashAccount: bank.id, expenseAutoApproveLimit: "500" })),
    ).rejects.toThrow();
    await updateAccountingSettings(
      admin,
      accountingSettingsSchema.parse({ defaultBankAccount: bank.id, expenseAutoApproveLimit: "500", defaultExpenseGstRate: "18" }),
    );
    const doc = await AccountsSettingsModel.findOne({ key: "default" }).lean();
    expect(doc?.accounting?.expenseAutoApproveLimitPaise).toBe(500_00);
    expect(doc?.accounting?.defaultExpenseGstRateBps).toBe(1800);
  });

  it("restricts who may change settings, ledgers and see bank accounts", async () => {
    const [admin, accountant, hrManager, staff, manager] = await Promise.all([
      createTestUser("admin"),
      createTestUser("accountant"),
      createTestUser("hr_manager"),
      createTestUser("staff"),
      createTestUser("manager"),
    ]);
    expect(hasPermission(admin, "accounts:settings")).toBe(true);
    for (const user of [accountant, hrManager, staff, manager]) expect(hasPermission(user, "accounts:settings")).toBe(false);
    expect(hasPermission(accountant, "journals:write")).toBe(true);
    expect(hasPermission(hrManager, "accounts:read")).toBe(false);
    expect(hasPermission(staff, "accounts:read")).toBe(false);
    // Money-account options: anyone who records money (payments, accounts, salary payments).
    const canPick = (u: typeof admin) => hasAnyPermission(u, ["payments:write", "accounts:read", "accounts:write", "payroll:pay"]);
    expect(canPick(accountant)).toBe(true);
    expect(canPick(manager)).toBe(true); // records customer payments
    expect(canPick(hrManager)).toBe(false);
    expect(canPick(staff)).toBe(false);
  });
});
