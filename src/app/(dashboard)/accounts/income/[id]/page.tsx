import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { IncomeActions } from "@/components/accounts/income-components";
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
import { INCOME_CATEGORY_LABELS, INCOME_STATUS_LABELS, PAYMENT_METHOD_LABELS } from "@/lib/constants";
import { hasPermission } from "@/lib/permissions";
import { INCOME_STATUS_TONES } from "@/lib/status-tones";
import { formatDate, formatDateTime, toDateInputValue } from "@/lib/utils/date";
import { formatINR, paiseToInput } from "@/lib/utils/money";
import { listEntityActivity } from "@/services/activity.service";
import { getIncome, journalEntriesForSource } from "@/services/accounts/income.service";
import { moneyAccountOptions } from "@/services/accounts/money-accounts";

export const metadata: Metadata = { title: "Income" };

async function IncomeDetail({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!hasPermission(user, "accounts:read")) return <AccessDenied />;
  const { id } = await params;
  const income = await getIncome(user, id);
  if (!income) notFound();
  const canWrite = hasPermission(user, "accounts:write");
  const [activity, entries, accounts] = await Promise.all([
    listEntityActivity("income", income.id),
    journalEntriesForSource("income", [income.id]),
    canWrite ? moneyAccountOptions() : Promise.resolve([]),
  ]);

  return (
    <>
      <PageHeader
        back={{ href: "/accounts/income", label: "Income" }}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {income.incomeNumber}
            <EnumBadge value={income.status} labels={INCOME_STATUS_LABELS} tones={INCOME_STATUS_TONES} />
          </span>
        }
        description={`${INCOME_CATEGORY_LABELS[income.category]} · ${income.clientName || "Client not set"} · ${formatDate(income.date)}`}
        actions={
          income.status !== "cancelled" && (
            <IncomeActions
              variant="detail"
              canWrite={canWrite}
              accounts={accounts}
              income={{ id: income.id, incomeNumber: income.incomeNumber, status: income.status, method: income.method, accountId: income.accountId }}
              edit={{
                id: income.id,
                status: income.status,
                customerOption: income.customerId ? { value: income.customerId, label: income.clientName } : null,
                projectOption: income.projectId ? { value: income.projectId, label: income.projectName ?? "Project" } : null,
                receipt: income.receipt,
                values: {
                  category: income.category,
                  customer: income.customerId ?? "",
                  project: income.projectId ?? "",
                  clientName: income.customerId ? "" : income.clientName,
                  serviceReference: income.serviceReference,
                  amount: paiseToInput(income.amountPaise),
                  date: toDateInputValue(income.date),
                  method: income.method,
                  account: income.accountId ?? "",
                  invoiceNumber: income.invoiceNumber,
                  reference: income.reference,
                  status: income.status,
                  remarks: income.remarks,
                  receipt: income.receipt?.id ?? "",
                },
              }}
            />
          )
        }
      />
      <div className="stagger grid gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Income details</CardTitle>
            </CardHeader>
            <CardContent>
              <DetailList
                items={[
                  { label: "Amount", value: <span className="text-base font-semibold">{formatINR(income.amountPaise)}</span> },
                  { label: "Category", value: INCOME_CATEGORY_LABELS[income.category] },
                  {
                    label: "Client",
                    value: income.customerId ? (
                      <Link href={`/customers/${income.customerId}`} className="text-primary hover:underline">
                        {income.clientName}
                      </Link>
                    ) : (
                      income.clientName
                    ),
                  },
                  {
                    label: "Project",
                    value: income.projectId ? (
                      <Link href={`/projects/${income.projectId}`} className="text-primary hover:underline">
                        {income.projectName}
                      </Link>
                    ) : null,
                  },
                  { label: "Service reference", value: income.serviceReference },
                  { label: income.status === "pending" ? "Expected date" : "Payment date", value: formatDate(income.date) },
                  { label: "Payment method", value: PAYMENT_METHOD_LABELS[income.method] },
                  { label: "Bank / cash account", value: income.accountName },
                  { label: "Invoice number", value: income.invoiceNumber },
                  { label: "Transaction reference", value: income.reference },
                  { label: "Recorded by", value: income.createdByName ? `${income.createdByName} · ${formatDateTime(income.createdAt)}` : null },
                  ...(income.status === "cancelled"
                    ? [{ label: "Cancelled", value: `${income.cancelledAt ? formatDateTime(income.cancelledAt) : ""} — ${income.cancelReason}`, wide: true }]
                    : []),
                  { label: "Remarks", value: income.remarks, wide: true },
                ]}
              />
            </CardContent>
          </Card>
          <LedgerEntriesCard entries={entries} emptyText={income.status === "pending" ? "Pending income is posted when it is marked received." : undefined} />
        </div>
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Receipt</CardTitle>
            </CardHeader>
            <CardContent>
              <AttachmentList files={income.receipt ? [income.receipt] : []} emptyText="No receipt attached." />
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

export default function IncomeDetailPage(props: PageProps<"/accounts/income/[id]">) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <IncomeDetail params={props.params} />
    </Suspense>
  );
}
