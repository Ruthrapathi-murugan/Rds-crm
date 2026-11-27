import { inflateRawSync } from "node:zlib";
import { Types } from "mongoose";
import { beforeEach, describe, expect, it } from "vitest";
import { canManageRole, permissionsFor } from "@/lib/permissions";
import { LeadModel } from "@/models/lead";
import { attachFiles, readFile, sniffFileKind, uploadFile } from "@/services/file.service";
import { dashboardData } from "@/services/report.service";
import { normalizeJournalLines } from "@/lib/accounting/journal-rules";
import { fundingCreditAccountKey } from "@/lib/accounting/chart";
import { computeTimings, summarizeMonth } from "@/lib/hr/attendance-calc";
import { leaveYearBounds, monthBounds, monthDays } from "@/lib/hr/calendar";
import { calculatePayroll } from "@/lib/hr/payroll-calc";
import { withTransaction } from "@/lib/mongodb";
import { invoiceFormSchema, paymentFormSchema } from "@/lib/validations/finance";
import { buildXlsx, crc32 } from "@/lib/xlsx";
import { CompanySettingsModel } from "@/models/company-settings";
import { CustomerModel } from "@/models/customer";
import { JournalEntryModel } from "@/models/journal-entry";
import { PaymentModel } from "@/models/payment";
import { syncCrmPostings } from "@/services/accounts/crm-postings";
import { postJournal, systemAccountId } from "@/services/accounts/ledger.service";
import { ledgerAccountBalances, moneyAccountBalances } from "@/services/accounts/money-accounts";
import { cancelInvoice, createInvoice, issueInvoice } from "@/services/invoice.service";
import { recordPayment, voidPayment } from "@/services/payment.service";
import { createTestUser, resetDatabase } from "./helpers";

describe("journal rules", () => {
  it("accepts a balanced entry and drops zero lines", () => {
    const result = normalizeJournalLines([
      { account: "a", debitPaise: 1000 },
      { account: "b", creditPaise: 820 },
      { account: "c", creditPaise: 180 },
      { account: "d", creditPaise: 0 },
    ]);
    expect(result.totalPaise).toBe(1000);
    expect(result.lines).toHaveLength(3);
  });

  it("rejects unbalanced, one-sided, mixed and fractional lines", () => {
    expect(() => normalizeJournalLines([{ account: "a", debitPaise: 100 }, { account: "b", creditPaise: 99 }])).toThrow(/equal/);
    expect(() => normalizeJournalLines([{ account: "a", debitPaise: 100 }])).toThrow(/at least/);
    expect(() => normalizeJournalLines([{ account: "a", debitPaise: 1, creditPaise: 1 }, { account: "b", debitPaise: 1 }])).toThrow(/both/);
    expect(() => normalizeJournalLines([{ account: "a", debitPaise: 1.5 }, { account: "b", creditPaise: 1.5 }])).toThrow(/whole/);
  });

  it("never classifies funding as income", () => {
    expect(fundingCreditAccountKey("owner_investment", false)).toBe("owner_capital");
    expect(fundingCreditAccountKey("personal_capital", true)).toBe("owner_capital");
    expect(fundingCreditAccountKey("external_investment", false)).toBe("investor_capital");
    expect(fundingCreditAccountKey("business_loan", false)).toBe("loans_payable");
    expect(fundingCreditAccountKey("business_funding", true)).toBe("other_borrowings");
    expect(fundingCreditAccountKey("other_funding", false)).toBe("other_capital");
  });
});

describe("HR calendar and attendance rules", () => {
  const rules = {
    workdayStart: "09:30",
    workdayEnd: "18:30",
    graceMinutes: 10,
    fullDayMinutes: 480,
    halfDayMinutes: 240,
    overtimeEnabled: true,
    overtimeThresholdMinutes: 30,
  };
  const at = (time: string) => new Date(`2026-11-02T${time}:00+05:30`);

  it("works in IST regardless of server timezone", () => {
    expect(monthDays("2026-02")).toHaveLength(28);
    expect(monthDays("2026-11")[0].weekday).toBe(0); // 1 Nov 2026 is a Sunday
    const { start, end } = monthBounds("2026-11");
    expect(start.toISOString()).toBe("2026-10-31T18:30:00.000Z");
    expect(end.toISOString()).toBe("2026-11-30T18:29:59.999Z");
    expect(leaveYearBounds("2027-02-10", 4)).toMatchObject({ fromKey: "2026-04-01", toKey: "2027-03-31" });
  });

  it("computes late, early, overtime and status from settings", () => {
    expect(computeTimings(at("09:35"), at("18:30"), rules)).toMatchObject({ lateMinutes: 0, earlyLeaveMinutes: 0, overtimeMinutes: 0, status: "present" });
    expect(computeTimings(at("09:45"), at("18:00"), rules)).toMatchObject({ lateMinutes: 15, earlyLeaveMinutes: 30, workedMinutes: 495, status: "present" });
    expect(computeTimings(at("09:30"), at("19:30"), rules).overtimeMinutes).toBe(60);
    expect(computeTimings(at("09:30"), at("18:50"), rules).overtimeMinutes).toBe(0); // within threshold
    expect(computeTimings(at("09:30"), at("14:00"), rules).status).toBe("half_day");
    expect(computeTimings(at("09:30"), at("11:00"), rules).status).toBe("absent");
    expect(computeTimings(at("09:30"), null, rules).status).toBe("present");
  });

  it("summarises a month: weekly offs, holidays, unmarked days, joining date", () => {
    const summary = summarizeMonth(
      [
        { dateKey: "2026-11-02", status: "present", lateMinutes: 12 },
        { dateKey: "2026-11-03", status: "half_day" },
        { dateKey: "2026-11-04", status: "leave", leave: { type: "casual", fraction: 1 } },
        { dateKey: "2026-11-05", status: "leave", leave: { type: "unpaid", fraction: 0.5 } },
        { dateKey: "2026-11-06", status: "absent" },
        { dateKey: "2026-11-08", status: "present", overtimeMinutes: 120 }, // Sunday worked
      ],
      { month: "2026-11", weeklyOffDays: [0], holidays: ["2026-11-14"], joiningKey: "2026-11-02", todayKey: "2026-11-10" },
    );
    // November 2026: 30 days, 5 Sundays, 1 holiday → 24 working days; 1 Nov is a Sunday.
    expect(summary.workingDays).toBe(24);
    expect(summary.weeklyOffs).toBe(5);
    expect(summary.holidays).toBe(1);
    expect(summary.notEmployedDays).toBe(0);
    expect(summary.presentDays).toBe(1 + 0.5 + 0.5 + 1); // includes the Sunday worked and the worked half of 5 Nov
    expect(summary.halfDays).toBe(1);
    expect(summary.paidLeaveDays).toBe(1);
    expect(summary.unpaidLeaveDays).toBe(0.5);
    // Absent: 6 Nov + unmarked 7 and 9 Nov (10 Nov is today → upcoming).
    expect(summary.absentDays).toBe(3);
    expect(summary.unmarkedDays).toBe(2);
    expect(summary.lateDays).toBe(1);
    expect(summary.overtimeMinutes).toBe(120);
    expect(summary.payableDays).toBe(24 - 3 - 0.5 - 0.5);
  });
});

describe("payroll formula", () => {
  const base = {
    basicPaise: 20_000_00,
    allowances: [{ name: "HRA", amountPaise: 6_000_00 }],
    structureDeductions: [{ name: "Professional tax", amountPaise: 200_00 }],
    extraDeductions: [],
    incentivesPaise: 1_000_00,
    bonusPaise: 0,
    advanceRecoveryPaise: 2_000_00,
    attendance: { workingDays: 26, absentDays: 1, halfDays: 1, unpaidLeaveDays: 1, notEmployedDays: 0, overtimeMinutes: 240 },
    rules: { fullDayMinutes: 480, overtimeEnabled: true, overtimeRateBps: 15_000 },
  };

  it("matches Net = Basic + Allowances + Incentives + Bonus + Overtime − Deductions − Advances", () => {
    const r = calculatePayroll(base);
    expect(r.fixedPaise).toBe(26_000_00);
    expect(r.attendanceDeductionPaise).toBe(1_500_00); // 1.5 days × ₹1,000
    expect(r.leaveDeductionPaise).toBe(1_000_00);
    expect(r.overtimePaise).toBe(750_00); // 4 h × ₹125/h × 1.5
    expect(r.grossEarningsPaise).toBe(26_000_00 + 1_000_00 + 750_00 - 1_500_00 - 1_000_00);
    expect(r.netPaise).toBe(r.grossEarningsPaise - 200_00 - 2_000_00);
    expect(r.grossEarningsPaise).toBe(r.netPaise + r.otherDeductionsPaise + r.advanceRecoveryPaise);
  });

  it("caps deductions and advance recovery at what the month can bear", () => {
    const r = calculatePayroll({
      ...base,
      incentivesPaise: 0,
      attendance: { ...base.attendance, absentDays: 26, halfDays: 0, unpaidLeaveDays: 0, overtimeMinutes: 0 },
    });
    expect(r.grossEarningsPaise).toBe(0);
    expect(r.netPaise).toBe(0);
    expect(r.advanceRecoveryPaise).toBe(0);
    expect(r.otherDeductions).toEqual([]);
    expect(r.warnings.length).toBeGreaterThan(0);
  });
});

describe("xlsx writer", () => {
  it("writes a valid zip with the workbook parts", () => {
    const buffer = buildXlsx([{ name: "P&L: FY 26/27", preamble: ["Profit & Loss"], columns: [{ header: "Account" }, { header: "Amount", money: true }], rows: [{ cells: ["Revenue <&>", 1250.5] }, { cells: ["=1+1", null], bold: true }] }]);
    expect(buffer.subarray(0, 4).toString("hex")).toBe("504b0304");
    // Walk the local file headers and check CRCs.
    const names: string[] = [];
    let offset = 0;
    while (buffer.readUInt32LE(offset) === 0x04034b50) {
      const crc = buffer.readUInt32LE(offset + 14);
      const size = buffer.readUInt32LE(offset + 18);
      const nameLength = buffer.readUInt16LE(offset + 26);
      const name = buffer.subarray(offset + 30, offset + 30 + nameLength).toString();
      const data = inflateRawSync(buffer.subarray(offset + 30 + nameLength, offset + 30 + nameLength + size));
      expect(crc32(data)).toBe(crc);
      if (name.endsWith("sheet1.xml")) {
        expect(data.toString()).toContain("Revenue &lt;&amp;&gt;");
        expect(data.toString()).toContain("<v>1250.5</v>");
        expect(data.toString()).not.toContain("<f>");
      }
      names.push(name);
      offset += 30 + nameLength + size;
    }
    expect(names).toEqual(expect.arrayContaining(["[Content_Types].xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml", "xl/styles.xml"]));
  });
});

describe("roles for Accounts & HR", () => {
  it("separates duties between accountant, HR manager and staff", () => {
    const acc = permissionsFor("accountant");
    expect(acc).toEqual(expect.arrayContaining(["accounts:read", "accounts:write", "payroll:pay", "journals:write", "invoices:write"]));
    expect(acc).not.toEqual(expect.arrayContaining(["payroll:approve"]));
    expect(acc).not.toContain("expenses:approve");
    expect(acc).not.toContain("hr:write");
    expect(acc).not.toContain("leads:read");

    const hr = permissionsFor("hr_manager");
    expect(hr).toEqual(expect.arrayContaining(["hr:write", "attendance:manage", "leave:approve", "payroll:manage"]));
    expect(hr).not.toContain("accounts:read");
    expect(hr).not.toContain("payroll:pay");

    const staff = permissionsFor("staff");
    for (const p of ["hr:read", "payroll:read", "accounts:read", "attendance:manage", "leave:approve"] as const) expect(staff).not.toContain(p);
    expect(permissionsFor("admin")).toEqual(expect.arrayContaining(["payroll:approve", "expenses:approve", "accounts:settings"]));
  });

  it("lets admins manage the new roles but not the reverse", () => {
    expect(canManageRole("admin", "accountant")).toBe(true);
    expect(canManageRole("admin", "hr_manager")).toBe(true);
    expect(canManageRole("accountant", "staff")).toBe(false);
    expect(canManageRole("hr_manager", "staff")).toBe(false);
  });
});

describe("file uploads", () => {
  beforeEach(resetDatabase);
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  const PDF = new TextEncoder().encode("%PDF-1.4\n%test\n");

  it("detects types from bytes, not names", () => {
    expect(sniffFileKind(PNG)).toBe("png");
    expect(sniffFileKind(PDF)).toBe("pdf");
    expect(sniffFileKind(new TextEncoder().encode("<script>alert(1)</script>"))).toBeNull();
  });

  it("checks permission, type and ownership on upload, attach and read", async () => {
    const accountant = await createTestUser("accountant");
    const staff = await createTestUser("staff");
    const other = await createTestUser("accountant");
    await expect(uploadFile(staff, { category: "expense_bill", filename: "bill.pdf", bytes: PDF })).rejects.toThrow(/cannot upload/);
    await expect(uploadFile(accountant, { category: "expense_bill", filename: "bill.html", bytes: new TextEncoder().encode("<html>") })).rejects.toThrow(/PDF/);
    await expect(uploadFile(accountant, { category: "employee_photo", filename: "x.pdf", bytes: PDF })).rejects.toThrow(/cannot upload|image/);

    const file = await uploadFile(accountant, { category: "expense_bill", filename: "../../evil name.exe", bytes: PDF });
    // Path separators are stripped and the extension follows the real content.
    expect(file.filename).not.toMatch(/[\\/]/);
    expect(file.filename.endsWith(".pdf")).toBe(true);
    expect(file.contentType).toBe("application/pdf");

    const entity = new Types.ObjectId();
    // Another user cannot attach someone else's unattached upload.
    await expect(attachFiles(null, other, [file.id], "expense_bill", entity)).rejects.toThrow(/cannot be used/);
    await expect(attachFiles(null, accountant, [file.id], "income_receipt", entity)).rejects.toThrow(/cannot be used/);
    await attachFiles(null, accountant, [file.id], "expense_bill", entity);

    const read = await readFile(accountant, file.id);
    expect(Buffer.from(read.buffer).subarray(0, 5).toString()).toBe("%PDF-");
    await expect(readFile(staff, file.id)).rejects.toThrow(/not found/);
  });
});

describe("CRM dashboard for finance-only roles", () => {
  beforeEach(resetDatabase);
  it("does not expose leads to an accountant", async () => {
    const staff = await createTestUser("staff");
    await LeadModel.create({ leadNumber: "LD-1", contactName: "Secret Lead", phone: "9876543210", source: "website", createdBy: staff.id });
    const accountant = await createTestUser("accountant");
    const data = await dashboardData(accountant);
    expect(data.kpis.totalLeads).toBe(0);
    expect(JSON.stringify(data)).not.toContain("Secret Lead");
  });
});

describe("ledger posting for CRM invoices and payments", () => {
  beforeEach(resetDatabase);

  async function setup() {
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
    const admin = await createTestUser("admin");
    const customer = await CustomerModel.create({
      customerNumber: "CU-1",
      name: "Hotel Owner",
      businessName: "Sea View Hotel",
      phone: "9876543210",
      state: "Tamil Nadu",
      createdBy: admin.id,
    });
    const draft = await createInvoice(
      admin,
      invoiceFormSchema.parse({
        customer: customer._id.toString(),
        taxMode: "intra_state",
        issueDate: "2026-10-23",
        dueDate: "2026-11-07",
        items: [{ description: "Website", quantity: "1", unitPrice: "50000", discount: "", taxRate: "18" }],
      }),
    );
    const issued = await issueInvoice(admin, draft.id);
    return { admin, customer, invoiceId: issued.id };
  }

  const balance = async (key: string) => {
    const id = await systemAccountId(key);
    const [row] = await ledgerAccountBalances([id]);
    return { debit: row?.debitPaise ?? 0, credit: row?.creditPaise ?? 0 };
  };

  it("posts issue, payment, void and cancellation as balanced entries", async () => {
    const { admin, invoiceId } = await setup();
    expect(await balance("accounts_receivable")).toEqual({ debit: 59_000_00, credit: 0 });
    expect(await balance("invoice_revenue")).toEqual({ debit: 0, credit: 50_000_00 });
    expect(await balance("gst_output_cgst")).toEqual({ debit: 0, credit: 4_500_00 });
    expect(await balance("gst_output_sgst")).toEqual({ debit: 0, credit: 4_500_00 });

    const payment = await recordPayment(
      admin,
      paymentFormSchema.parse({ invoice: invoiceId, paidAt: "2026-10-25", amount: "20000", method: "upi", idempotencyKey: "pay-key-0001" }),
    );
    const stored = await PaymentModel.findById(payment.id).lean();
    expect(stored?.account).toBeTruthy(); // default bank account was created and used
    const [bank] = await moneyAccountBalances();
    expect(bank).toMatchObject({ type: "bank", balancePaise: 20_000_00 });
    expect(await balance("accounts_receivable")).toEqual({ debit: 59_000_00, credit: 20_000_00 });

    await voidPayment(admin, payment.id, "Bounced");
    expect((await moneyAccountBalances()).find((a) => a.type === "bank")?.balancePaise).toBe(0);
    await cancelInvoice(admin, invoiceId, "Duplicate");
    const ar = await balance("accounts_receivable");
    expect(ar.debit - ar.credit).toBe(0);

    // Every entry balances.
    const entries = await JournalEntryModel.find().lean();
    expect(entries).toHaveLength(4);
    for (const e of entries) {
      const dr = e.lines.reduce((t, l) => t + (l.debitPaise ?? 0), 0);
      const cr = e.lines.reduce((t, l) => t + (l.creditPaise ?? 0), 0);
      expect(dr).toBe(cr);
    }
  });

  it("prevents posting the same event twice and syncs legacy records once", async () => {
    const { admin, invoiceId } = await setup();
    const ar = await systemAccountId("accounts_receivable");
    const revenue = await systemAccountId("invoice_revenue");
    await expect(
      withTransaction((session) =>
        postJournal(session, {
          date: new Date(),
          narration: "duplicate",
          source: { type: "invoice", id: invoiceId, event: "issued" },
          lines: [
            { account: ar, debitPaise: 100 },
            { account: revenue, creditPaise: 100 },
          ],
          user: admin,
        }),
      ),
    ).rejects.toThrow(/already been posted/);

    // Simulate a legacy invoice: remove its entry, then sync twice.
    await JournalEntryModel.deleteMany({});
    expect(await syncCrmPostings(admin)).toMatchObject({ invoices: 1 });
    expect(await syncCrmPostings(admin)).toMatchObject({ invoices: 0, payments: 0 });
    expect(await JournalEntryModel.countDocuments()).toBe(1);
  });
});
