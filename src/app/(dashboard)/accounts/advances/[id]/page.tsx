import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActivityTimeline } from "@/components/common/activity-timeline";
import { DetailList } from "@/components/common/detail-list";
import { PageHeader } from "@/components/common/page-header";
import { EnumBadge, StatusBadge } from "@/components/common/status-badge";
import { DataCard } from "@/components/data-table/data-card";
import { DetailSkeleton } from "@/components/data-table/table-skeleton";
import { AdvanceActions } from "@/components/payroll/advance-actions";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireUser } from "@/lib/auth/current-user";
import { ADVANCE_STATUS_LABELS } from "@/lib/constants";
import { formatMonthKey } from "@/lib/hr/calendar";
import { hasPermission } from "@/lib/permissions";
import { ADVANCE_STATUS_TONES } from "@/lib/status-tones";
import { formatDate, formatDateTime } from "@/lib/utils/date";
import { formatINR } from "@/lib/utils/money";
import { listEntityActivity } from "@/services/activity.service";
import { canSeeAllAdvances, getAdvance } from "@/services/hr/advance.service";
import { getOwnEmployee } from "@/services/hr/employee-access";

export const metadata: Metadata = { title: "Salary advance" };

async function AdvanceDetailView({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const advance = await getAdvance(user, id);
  if (!advance) notFound();
  const all = canSeeAllAdvances(user);
  const [activity, own] = await Promise.all([
    all ? listEntityActivity("salary_advance", advance.id) : Promise.resolve([]),
    getOwnEmployee(user),
  ]);
  const can = {
    review: hasPermission(user, "advances:approve"),
    pay: hasPermission(user, "payroll:pay"),
    cancel: hasPermission(user, "advances:approve") || own?.id === advance.employeeId,
  };
  const principal = advance.approvedPaise || advance.requestedPaise;
  const recoveredPct = principal ? Math.round((advance.recoveredPaise / principal) * 100) : 0;

  return (
    <>
      <PageHeader
        back={{ href: "/accounts/advances", label: "Salary advances" }}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {advance.advanceNumber}
            <EnumBadge value={advance.status} labels={ADVANCE_STATUS_LABELS} tones={ADVANCE_STATUS_TONES} />
          </span>
        }
        description={`${advance.employeeName}${advance.employeeCode ? ` · ${advance.employeeCode}` : ""} · requested ${formatDate(advance.createdAt)}`}
        actions={<AdvanceActions advance={advance} status={advance.status} can={can} showOpen={false} trigger="button" />}
      />

      <div className="stagger grid gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Advance details</CardTitle>
            </CardHeader>
            <CardContent>
              <DetailList
                items={[
                  { label: "Requested", value: formatINR(advance.requestedPaise) },
                  { label: "Approved", value: advance.approvedPaise ? formatINR(advance.approvedPaise) : null },
                  { label: "Monthly deduction", value: advance.monthlyDeductionPaise ? formatINR(advance.monthlyDeductionPaise) : null },
                  { label: "Recovery starts", value: advance.recoveryStartMonth ? formatMonthKey(advance.recoveryStartMonth) : null },
                  { label: "Reviewed", value: advance.reviewedAt ? `${formatDateTime(advance.reviewedAt)}${advance.reviewedByName ? ` by ${advance.reviewedByName}` : ""}` : null },
                  { label: "Paid out", value: advance.disbursedAt ? formatDate(advance.disbursedAt) : null },
                  ...(advance.disbursement
                    ? [
                        {
                          label: "Paid from",
                          value: [advance.disbursement.accountName, advance.disbursement.methodLabel, advance.disbursement.reference && `Ref ${advance.disbursement.reference}`]
                            .filter(Boolean)
                            .join(" · "),
                        },
                      ]
                    : []),
                  { label: "Settled", value: advance.settledAt ? formatDate(advance.settledAt) : null },
                  { label: "Reason", value: advance.reason, wide: true },
                  { label: advance.status === "rejected" ? "Reason for rejection" : "Review note", value: advance.reviewNote, wide: true },
                ]}
              />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Recovery history</CardTitle>
            </CardHeader>
            <CardContent>
              {advance.recoveries.length === 0 ? (
                <p className="text-muted-foreground text-sm">Nothing recovered yet.</p>
              ) : (
                <DataCard className="shadow-none">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-muted/40 hover:bg-muted/40">
                        <TableHead>Date</TableHead>
                        <TableHead>How</TableHead>
                        <TableHead className="text-right">Amount</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {advance.recoveries.map((r) => (
                        <TableRow key={r.id}>
                          <TableCell className="whitespace-nowrap">{formatDate(r.date)}</TableCell>
                          <TableCell>
                            {r.kind === "payroll" ? (
                              <span className="flex flex-wrap items-center gap-2">
                                <StatusBadge tone="primary">Payroll</StatusBadge>
                                {r.payslipId && r.month ? (
                                  <Link href={`/accounts/payroll/${r.payslipId}`} className="hover:text-primary text-sm">
                                    {formatMonthKey(r.month)} payslip
                                  </Link>
                                ) : null}
                              </span>
                            ) : (
                              <span className="flex flex-wrap items-center gap-2">
                                <StatusBadge tone="success">Direct</StatusBadge>
                                <span className="text-muted-foreground text-xs">
                                  {[r.methodLabel, r.accountName, r.reference && `Ref ${r.reference}`].filter(Boolean).join(" · ")}
                                </span>
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="text-right font-medium">{formatINR(r.amountPaise)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </DataCard>
              )}
            </CardContent>
          </Card>
        </div>
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Balance</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Recovered</span>
                <span className="font-medium tabular-nums">{formatINR(advance.recoveredPaise)}</span>
              </div>
              <Progress value={recoveredPct} aria-label={`${recoveredPct}% recovered`} />
              <div className="flex justify-between font-semibold">
                <span>Outstanding</span>
                <span className="tabular-nums">{formatINR(advance.outstandingPaise)}</span>
              </div>
            </CardContent>
          </Card>
          {all && (
            <Card>
              <CardHeader>
                <CardTitle>Activity</CardTitle>
              </CardHeader>
              <CardContent>
                <ActivityTimeline entries={activity} />
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

export default function AdvancePage(props: PageProps<"/accounts/advances/[id]">) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <AdvanceDetailView params={props.params} />
    </Suspense>
  );
}
