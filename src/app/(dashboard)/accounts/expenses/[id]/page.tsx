import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ExpenseActions } from "@/components/accounts/expense-components";
import { LedgerEntriesCard } from "@/components/accounts/ledger-entries-card";
import { AccessDenied } from "@/components/common/access-denied";
import { ActivityTimeline } from "@/components/common/activity-timeline";
import { DetailList } from "@/components/common/detail-list";
import { PageHeader } from "@/components/common/page-header";
import { EnumBadge } from "@/components/common/status-badge";
import { DetailSkeleton } from "@/components/data-table/table-skeleton";
import { AttachmentList } from "@/components/forms/file-upload-field";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/auth/current-user";
import { EXPENSE_CATEGORY_LABELS, EXPENSE_STATUS_LABELS, PAYMENT_METHOD_LABELS } from "@/lib/constants";
import { hasPermission } from "@/lib/permissions";
import { EXPENSE_STATUS_TONES } from "@/lib/status-tones";
import { formatDate, formatDateTime, toDateInputValue } from "@/lib/utils/date";
import { formatINR, paiseToInput } from "@/lib/utils/money";
import { listEntityActivity } from "@/services/activity.service";
import { getExpense } from "@/services/accounts/expense.service";
import { journalEntriesForSource } from "@/services/accounts/income.service";
import { moneyAccountOptions } from "@/services/accounts/money-accounts";

export const metadata: Metadata = { title: "Expense" };

async function ExpenseDetail({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!hasPermission(user, "accounts:read")) return <AccessDenied />;
  const { id } = await params;
  const expense = await getExpense(user, id);
  if (!expense) notFound();
  const permissions = { write: hasPermission(user, "accounts:write"), approve: hasPermission(user, "expenses:approve") };
  const [activity, entries, accounts] = await Promise.all([
    listEntityActivity("expense", expense.id),
    journalEntriesForSource("expense", [expense.id]),
    permissions.write ? moneyAccountOptions() : Promise.resolve([]),
  ]);

  return (
    <>
      <PageHeader
        back={{ href: "/accounts/expenses", label: "Expenses" }}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {expense.description}
            <EnumBadge value={expense.status} labels={EXPENSE_STATUS_LABELS} tones={EXPENSE_STATUS_TONES} />
          </span>
        }
        description={`${expense.expenseNumber} · ${EXPENSE_CATEGORY_LABELS[expense.category]} · ${formatDate(expense.expenseDate)}`}
        actions={
          <ExpenseActions
            variant="detail"
            expense={{ id: expense.id, expenseNumber: expense.expenseNumber, status: expense.status, totalPaise: expense.totalPaise }}
            accounts={accounts}
            permissions={permissions}
            edit={{
              id: expense.id,
              attachments: expense.attachments,
              values: {
                category: expense.category,
                description: expense.description,
                vendorName: expense.vendorName,
                vendorPhone: expense.vendorPhone,
                vendorGstin: expense.vendorGstin,
                billNumber: expense.billNumber,
                expenseDate: toDateInputValue(expense.expenseDate),
                amount: paiseToInput(expense.amountPaise),
                gst: paiseToInput(expense.gstPaise),
                attachments: expense.attachments.map((a) => a.id),
                notes: expense.notes,
                payNow: false,
                paidAt: "",
                method: "",
                account: "",
                paymentReference: "",
              },
            }}
          />
        }
      />
      <div className="stagger grid gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Expense details</CardTitle>
            </CardHeader>
            <CardContent>
              <DetailList
                items={[
                  { label: "Amount (before GST)", value: formatINR(expense.amountPaise) },
                  { label: "GST (input credit)", value: formatINR(expense.gstPaise) },
                  { label: "Total", value: <span className="text-base font-semibold">{formatINR(expense.totalPaise)}</span> },
                  { label: "Category", value: EXPENSE_CATEGORY_LABELS[expense.category] },
                  { label: "Vendor", value: expense.vendorName },
                  { label: "Vendor phone", value: expense.vendorPhone },
                  { label: "Vendor GSTIN", value: expense.vendorGstin },
                  { label: "Bill number", value: expense.billNumber },
                  { label: "Expense date", value: formatDate(expense.expenseDate) },
                  { label: "Recorded by", value: expense.createdByName ? `${expense.createdByName} · ${formatDateTime(expense.createdAt)}` : null },
                  { label: "Notes", value: expense.notes, wide: true },
                ]}
              />
            </CardContent>
          </Card>
          <LedgerEntriesCard entries={entries} emptyText="Expenses are posted to the ledger when they are paid." />
        </div>
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Approval &amp; payment</CardTitle>
            </CardHeader>
            <CardContent>
              <DetailList
                columns={1}
                items={[
                  {
                    label: expense.status === "rejected" ? "Rejected by" : "Approved by",
                    value: expense.reviewedByName ? `${expense.reviewedByName}${expense.reviewedAt ? ` · ${formatDateTime(expense.reviewedAt)}` : ""}` : "Not yet reviewed",
                  },
                  { label: "Review note", value: expense.reviewNote },
                  { label: "Paid on", value: expense.paidAt ? formatDate(expense.paidAt) : null },
                  {
                    label: "Paid via",
                    value: expense.method ? `${PAYMENT_METHOD_LABELS[expense.method]}${expense.accountName ? ` · ${expense.accountName}` : ""}` : null,
                  },
                  { label: "Payment reference", value: expense.paymentReference },
                  ...(expense.status === "cancelled"
                    ? [{ label: "Cancelled", value: `${expense.cancelledAt ? formatDateTime(expense.cancelledAt) : ""} — ${expense.cancelReason}` }]
                    : []),
                ]}
              />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Bills &amp; receipts</CardTitle>
            </CardHeader>
            <CardContent>
              <AttachmentList files={expense.attachments} emptyText="No bill attached." />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Activity</CardTitle>
            </CardHeader>
            <CardContent>
              <ActivityTimeline entries={activity} />
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}

export default function ExpenseDetailPage(props: PageProps<"/accounts/expenses/[id]">) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <ExpenseDetail params={props.params} />
    </Suspense>
  );
}
