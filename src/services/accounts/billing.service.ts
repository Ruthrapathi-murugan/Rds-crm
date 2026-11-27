import "server-only";
import { connectToDatabase } from "@/lib/mongodb";
import { endOfDayIST, startOfMonthIST } from "@/lib/utils/date";
import { InvoiceModel } from "@/models/invoice";
import type { SessionUser } from "@/types";
import { invoiceSummary } from "../invoice.service";
import { listPayments, paymentSummary, type PaymentRow } from "../payment.service";
import { financialTotals, receivablesAging } from "../report.service";

export type BillingInvoiceRow = {
  id: string;
  invoiceNumber: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  issueDate: string;
  dueDate: string;
  totalPaise: number;
  balancePaise: number;
  daysOverdue: number;
  bucket: string;
  lastEmailedAt: string | null;
};

/**
 * Invoices & Payments hub: figures from the existing invoice and payment
 * modules (no separate data), plus outstanding invoices with the client's
 * email for payment reminders.
 */
export async function billingOverview(user: SessionUser, now = new Date()) {
  await connectToDatabase();
  const month = { from: startOfMonthIST(now), to: endOfDayIST(now) };
  const [thisMonth, summary, payments, aging, recent] = await Promise.all([
    financialTotals(month),
    invoiceSummary(),
    paymentSummary(now),
    receivablesAging(now),
    listPayments(user, { page: 1, pageSize: 8, q: "", sort: "paidAt", dir: "desc" }),
  ]);
  const invoices = await InvoiceModel.find({ _id: { $in: aging.rows.map((r) => r.id) } })
    .select("billTo.email sentAt")
    .lean();
  const extra = new Map(invoices.map((i) => [i._id.toString(), { email: i.billTo?.email ?? "", sentAt: i.sentAt ?? null }]));
  const outstanding: BillingInvoiceRow[] = aging.rows
    .map((r) => ({
      ...r,
      customerEmail: extra.get(r.id)?.email ?? "",
      lastEmailedAt: extra.get(r.id)?.sentAt?.toISOString() ?? null,
    }))
    .sort((a, b) => b.daysOverdue - a.daysOverdue || a.dueDate.localeCompare(b.dueDate));
  return {
    invoicedThisMonthPaise: thisMonth.invoicedPaise,
    receivedThisMonthPaise: payments.thisMonth,
    outstandingPaise: summary.outstanding,
    overduePaise: summary.overdue,
    overdueCount: summary.overdueCount,
    draftCount: summary.drafts,
    buckets: aging.buckets,
    outstanding,
    recentPayments: recent.rows as PaymentRow[],
  };
}
