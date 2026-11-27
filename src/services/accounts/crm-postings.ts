import "server-only";
import type { ClientSession, Types } from "mongoose";
import type { PaymentMethod } from "@/lib/constants";
import { connectToDatabase, withTransaction } from "@/lib/mongodb";
import { InvoiceModel } from "@/models/invoice";
import { PaymentModel } from "@/models/payment";
import type { SessionUser } from "@/types";
import { logActivity } from "../activity.service";
import { isPosted, postJournal, reverseJournal, systemAccountIds } from "./ledger.service";
import { resolveMoneyAccount } from "./money-accounts";

/**
 * Ledger postings for the existing CRM invoices and customer payments, so
 * the Accounts module never asks for the same money to be entered twice.
 *
 * Invoice issued:   Dr Accounts Receivable (total)
 *                   Cr Service Revenue (taxable) · Cr CGST/SGST/IGST output
 * Invoice cancelled: reversal of the above.
 * Payment recorded: Dr Bank/Cash · Cr Accounts Receivable
 * Payment voided:   reversal of the above.
 */

type InvoiceLike = {
  _id: Types.ObjectId;
  invoiceNumber?: string | null;
  issueDate: Date;
  billTo?: { name?: string | null; businessName?: string | null } | null;
  totals?: { totalPaise?: number | null; cgstPaise?: number | null; sgstPaise?: number | null; igstPaise?: number | null } | null;
};

export async function postInvoiceIssued(session: ClientSession, invoice: InvoiceLike, user: Pick<SessionUser, "id"> | null) {
  const total = invoice.totals?.totalPaise ?? 0;
  if (total <= 0) return null;
  const cgst = invoice.totals?.cgstPaise ?? 0;
  const sgst = invoice.totals?.sgstPaise ?? 0;
  const igst = invoice.totals?.igstPaise ?? 0;
  const a = await systemAccountIds(
    { ar: "accounts_receivable", revenue: "invoice_revenue", cgst: "gst_output_cgst", sgst: "gst_output_sgst", igst: "gst_output_igst" },
    session,
  );
  const customer = invoice.billTo?.businessName || invoice.billTo?.name || "customer";
  return postJournal(session, {
    date: invoice.issueDate,
    narration: `Invoice ${invoice.invoiceNumber ?? ""} issued to ${customer}`,
    source: { type: "invoice", id: invoice._id, event: "issued", label: invoice.invoiceNumber ?? undefined },
    lines: [
      { account: a.ar, debitPaise: total, memo: customer },
      // Revenue takes whatever is not tax, so the entry always balances to the invoice total.
      { account: a.revenue, creditPaise: total - cgst - sgst - igst },
      { account: a.cgst, creditPaise: cgst },
      { account: a.sgst, creditPaise: sgst },
      { account: a.igst, creditPaise: igst },
    ],
    user,
  });
}

export async function reverseInvoiceIssued(
  session: ClientSession,
  invoice: Pick<InvoiceLike, "_id" | "invoiceNumber">,
  date: Date,
  user: Pick<SessionUser, "id"> | null,
) {
  return reverseJournal(session, {
    source: { type: "invoice", id: invoice._id, event: "issued" },
    date,
    narration: `Invoice ${invoice.invoiceNumber ?? ""} cancelled`,
    user,
  });
}

type PaymentLike = {
  _id: Types.ObjectId;
  paymentNumber: string;
  paidAt: Date;
  amountPaise: number;
  method: string;
  account?: Types.ObjectId | null;
};

/** Posts a customer payment and returns the bank/cash account it was received into. */
export async function postCustomerPayment(
  session: ClientSession,
  payment: PaymentLike,
  label: string,
  user: Pick<SessionUser, "id"> | null,
) {
  const money = await resolveMoneyAccount(session, payment.account ?? null, payment.method as PaymentMethod);
  const { ar } = await systemAccountIds({ ar: "accounts_receivable" }, session);
  await postJournal(session, {
    date: payment.paidAt,
    narration: `Payment ${payment.paymentNumber} received from ${label}`,
    source: { type: "customer_payment", id: payment._id, event: "received", label: payment.paymentNumber },
    lines: [
      { account: money.ledgerAccountId, debitPaise: payment.amountPaise, memo: label },
      { account: ar, creditPaise: payment.amountPaise, memo: label },
    ],
    user,
  });
  return money;
}

export async function reverseCustomerPayment(
  session: ClientSession,
  payment: Pick<PaymentLike, "_id" | "paymentNumber">,
  date: Date,
  user: Pick<SessionUser, "id"> | null,
) {
  return reverseJournal(session, {
    source: { type: "customer_payment", id: payment._id, event: "received" },
    date,
    narration: `Payment ${payment.paymentNumber} voided`,
    user,
  });
}

/**
 * Posts invoices and payments recorded before the ledger existed. Safe to
 * run any number of times: each record is posted at most once (the journal
 * source index guarantees it), and cancellations/voids are reversed.
 */
export async function syncCrmPostings(user: SessionUser) {
  await connectToDatabase();
  const counts = { invoices: 0, invoiceReversals: 0, payments: 0, paymentReversals: 0 };

  const invoices = await InvoiceModel.find({ status: { $ne: "draft" }, invoiceNumber: { $type: "string" } })
    .select("invoiceNumber issueDate billTo totals status cancelledAt")
    .lean();
  for (const invoice of invoices) {
    const issued = await isPosted({ type: "invoice", id: invoice._id, event: "issued" });
    const reversed = await isPosted({ type: "invoice", id: invoice._id, event: "issued:reversal" });
    if (issued && (invoice.status !== "cancelled" || reversed)) continue;
    await withTransaction(async (session) => {
      if (!issued && (await postInvoiceIssued(session, invoice, user))) counts.invoices++;
      if (invoice.status === "cancelled" && !reversed) {
        if (await reverseInvoiceIssued(session, invoice, invoice.cancelledAt ?? invoice.issueDate, user)) counts.invoiceReversals++;
      }
    });
  }

  const payments = await PaymentModel.find({}).select("paymentNumber paidAt amountPaise method account status voidedAt").lean();
  for (const payment of payments) {
    const posted = await isPosted({ type: "customer_payment", id: payment._id, event: "received" });
    const reversed = await isPosted({ type: "customer_payment", id: payment._id, event: "received:reversal" });
    if (posted && (payment.status !== "voided" || reversed)) continue;
    await withTransaction(async (session) => {
      if (!posted) {
        const money = await postCustomerPayment(session, payment, payment.paymentNumber, user);
        if (!payment.account) await PaymentModel.updateOne({ _id: payment._id }, { $set: { account: money.financialAccountId } }, { session });
        counts.payments++;
      }
      if (payment.status === "voided" && !reversed) {
        if (await reverseCustomerPayment(session, payment, payment.voidedAt ?? payment.paidAt, user)) counts.paymentReversals++;
      }
    });
  }

  if (counts.invoices + counts.payments + counts.invoiceReversals + counts.paymentReversals > 0) {
    await logActivity({
      actor: user,
      action: "journal.crm_synced",
      entityType: "journal",
      message: `Posted ${counts.invoices} invoice(s) and ${counts.payments} payment(s) from the CRM to the ledger`,
      sensitive: true,
      meta: counts,
    });
  }
  return counts;
}
