import "server-only";
import type { Types } from "mongoose";
import { connectToDatabase } from "@/lib/mongodb";
import { APP_TIME_ZONE } from "@/lib/utils/date";
import { ExpenseModel } from "@/models/expense";
import { InvoiceModel } from "@/models/invoice";
import { JournalEntryModel } from "@/models/journal-entry";
import { LedgerAccountModel } from "@/models/ledger-account";
import { monthsBetween, type DateRange } from "../report.service";

/**
 * GST working summary. Output tax and input credit per month come from the
 * GST ledger accounts (the same figures as the balance sheet); the GSTR-1
 * style breakdown (B2B / B2C by rate) comes from issued invoices. Returns
 * are filed on the GST portal — this is a preparation aid, not a filing.
 */

const GST_KEYS = { cgst: "gst_output_cgst", sgst: "gst_output_sgst", igst: "gst_output_igst", input: "gst_input" } as const;
type GstKey = keyof typeof GST_KEYS;

const ISSUED = ["sent", "partially_paid", "paid"];
const monthExpr = (field: string) => ({ $dateToString: { format: "%Y-%m", date: `$${field}`, timezone: APP_TIME_ZONE } });

export type GstMonth = {
  month: string;
  label: string;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  outputPaise: number;
  inputPaise: number;
  netPayablePaise: number;
};

export type GstRateRow = {
  supply: "b2b" | "b2c";
  rateBps: number;
  lines: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
};

export async function gstSummary(range: DateRange) {
  await connectToDatabase();
  const months = monthsBetween(range);
  const accounts = await LedgerAccountModel.find({ key: { $in: Object.values(GST_KEYS) } }).select("key").lean();
  const keyById = new Map(accounts.map((a) => [a._id.toString(), (Object.keys(GST_KEYS) as GstKey[]).find((k) => GST_KEYS[k] === a.key)!]));
  const ids = accounts.map((a) => a._id);

  const b2bFilter: Record<string, unknown> = {
    status: { $in: ISSUED },
    issueDate: { $gte: range.from, $lte: range.to },
    "billTo.gstin": { $nin: [null, ""] },
  };
  const [ledgerRows, rateRows, b2bDocs, itcDocs] = await Promise.all([
    ids.length
      ? JournalEntryModel.aggregate<{ _id: { account: Types.ObjectId; month: string }; debit: number; credit: number }>([
          { $match: { date: { $gte: range.from, $lte: range.to }, "lines.account": { $in: ids } } },
          { $unwind: "$lines" },
          { $match: { "lines.account": { $in: ids } } },
          {
            $group: {
              _id: { account: "$lines.account", month: monthExpr("date") },
              debit: { $sum: "$lines.debitPaise" },
              credit: { $sum: "$lines.creditPaise" },
            },
          },
        ])
      : Promise.resolve([]),
    InvoiceModel.aggregate<{ _id: { b2b: boolean; rate: number }; lines: number; taxable: number; cgst: number; sgst: number; igst: number }>([
      { $match: { status: { $in: ISSUED }, issueDate: { $gte: range.from, $lte: range.to } } },
      { $unwind: "$items" },
      {
        $group: {
          _id: { b2b: { $gt: [{ $strLenCP: { $ifNull: ["$billTo.gstin", ""] } }, 0] }, rate: { $ifNull: ["$items.taxRateBps", 0] } },
          lines: { $sum: 1 },
          taxable: { $sum: "$items.taxablePaise" },
          cgst: { $sum: { $ifNull: ["$items.cgstPaise", 0] } },
          sgst: { $sum: { $ifNull: ["$items.sgstPaise", 0] } },
          igst: { $sum: { $ifNull: ["$items.igstPaise", 0] } },
        },
      },
    ]),
    InvoiceModel.find(b2bFilter)
      .select("invoiceNumber issueDate billTo placeOfSupply totals")
      .sort({ issueDate: 1 })
      .lean(),
    ExpenseModel.find({ status: "paid", gstPaise: { $gt: 0 }, paidAt: { $gte: range.from, $lte: range.to } })
      .select("expenseNumber expenseDate paidAt vendorName vendorGstin billNumber amountPaise gstPaise totalPaise description")
      .sort({ paidAt: 1 })
      .lean(),
  ]);

  const cells = new Map<string, number>();
  for (const r of ledgerRows) {
    const key = keyById.get(r._id.account.toString());
    if (!key) continue;
    // Output tax is a liability (credit-normal); input credit an asset (debit-normal).
    const amount = key === "input" ? r.debit - r.credit : r.credit - r.debit;
    cells.set(`${key}|${r._id.month}`, (cells.get(`${key}|${r._id.month}`) ?? 0) + amount);
  }
  const monthly: GstMonth[] = months.map((m) => {
    const get = (k: GstKey) => cells.get(`${k}|${m.key}`) ?? 0;
    const output = get("cgst") + get("sgst") + get("igst");
    return {
      month: m.key,
      label: m.label,
      cgstPaise: get("cgst"),
      sgstPaise: get("sgst"),
      igstPaise: get("igst"),
      outputPaise: output,
      inputPaise: get("input"),
      netPayablePaise: output - get("input"),
    };
  });
  const sumMonths = (k: keyof Omit<GstMonth, "month" | "label">) => monthly.reduce((s, m) => s + m[k], 0);

  const byRate: GstRateRow[] = rateRows
    .map((r) => ({
      supply: (r._id.b2b ? "b2b" : "b2c") as "b2b" | "b2c",
      rateBps: r._id.rate,
      lines: r.lines,
      taxablePaise: r.taxable,
      cgstPaise: r.cgst,
      sgstPaise: r.sgst,
      igstPaise: r.igst,
    }))
    .sort((a, b) => a.supply.localeCompare(b.supply) || a.rateBps - b.rateBps);
  const invoiceTaxPaise = byRate.reduce((s, r) => s + r.cgstPaise + r.sgstPaise + r.igstPaise, 0);

  const totals = {
    cgstPaise: sumMonths("cgstPaise"),
    sgstPaise: sumMonths("sgstPaise"),
    igstPaise: sumMonths("igstPaise"),
    outputPaise: sumMonths("outputPaise"),
    inputPaise: sumMonths("inputPaise"),
    netPayablePaise: sumMonths("netPayablePaise"),
    taxablePaise: byRate.reduce((s, r) => s + r.taxablePaise, 0),
    b2bTaxablePaise: byRate.filter((r) => r.supply === "b2b").reduce((s, r) => s + r.taxablePaise, 0),
    b2cTaxablePaise: byRate.filter((r) => r.supply === "b2c").reduce((s, r) => s + r.taxablePaise, 0),
    invoiceTaxPaise,
  };

  return {
    from: range.from.toISOString(),
    to: range.to.toISOString(),
    monthly,
    byRate,
    totals,
    /** Non-zero when issued invoices have not all been posted to the ledger (run the CRM sync in Settings). */
    unpostedOutputPaise: invoiceTaxPaise - totals.outputPaise,
    b2bInvoices: b2bDocs.map((d) => ({
      id: d._id.toString(),
      invoiceNumber: d.invoiceNumber ?? "",
      issueDate: d.issueDate.toISOString(),
      customer: d.billTo?.businessName || d.billTo?.name || "",
      gstin: d.billTo?.gstin ?? "",
      placeOfSupply: d.placeOfSupply ?? d.billTo?.state ?? "",
      taxablePaise: d.totals?.taxablePaise ?? 0,
      cgstPaise: d.totals?.cgstPaise ?? 0,
      sgstPaise: d.totals?.sgstPaise ?? 0,
      igstPaise: d.totals?.igstPaise ?? 0,
      totalPaise: d.totals?.totalPaise ?? 0,
    })),
    inputCredits: itcDocs.map((d) => ({
      id: d._id.toString(),
      expenseNumber: d.expenseNumber,
      date: (d.paidAt ?? d.expenseDate).toISOString(),
      vendorName: d.vendorName ?? "",
      vendorGstin: d.vendorGstin ?? "",
      billNumber: d.billNumber ?? "",
      description: d.description,
      amountPaise: d.amountPaise,
      gstPaise: d.gstPaise ?? 0,
      totalPaise: d.totalPaise,
    })),
  };
}

export type GstSummary = Awaited<ReturnType<typeof gstSummary>>;
