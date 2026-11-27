import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AlertTriangle } from "lucide-react";
import { ActivityTimeline } from "@/components/common/activity-timeline";
import { DetailList } from "@/components/common/detail-list";
import { PageHeader } from "@/components/common/page-header";
import { EnumBadge } from "@/components/common/status-badge";
import { DataCard } from "@/components/data-table/data-card";
import { DetailSkeleton } from "@/components/data-table/table-skeleton";
import { PayslipActions } from "@/components/payroll/payslip-actions";
import { payslipLines } from "@/components/payroll/payslip-lines";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireUser } from "@/lib/auth/current-user";
import { PAYSLIP_STATUS_LABELS, SALARY_PAYMENT_STATUS_LABELS } from "@/lib/constants";
import { formatMonthKey } from "@/lib/hr/calendar";
import { hasPermission } from "@/lib/permissions";
import { PAYSLIP_STATUS_TONES, SALARY_PAYMENT_STATUS_TONES } from "@/lib/status-tones";
import { cn } from "@/lib/utils";
import { formatDate, formatDateTime } from "@/lib/utils/date";
import { formatINR, paiseToInput } from "@/lib/utils/money";
import { listEntityActivity } from "@/services/activity.service";
import { getPayslip } from "@/services/hr/payroll.service";

export const metadata: Metadata = { title: "Payslip" };

function AmountRows({ rows, total, totalLabel }: { rows: { label: string; amountPaise: number }[]; total: number; totalLabel: string }) {
  return (
    <dl className="flex flex-col text-sm">
      {rows.length === 0 && <p className="text-muted-foreground py-1.5">None</p>}
      {rows.map((row) => (
        <div key={row.label} className="flex justify-between gap-4 border-b border-dashed py-1.5 last:border-0">
          <dt className="text-muted-foreground">{row.label}</dt>
          <dd className="tabular-nums">{formatINR(row.amountPaise)}</dd>
        </div>
      ))}
      <div className="mt-1 flex justify-between gap-4 border-t pt-2 font-semibold">
        <dt>{totalLabel}</dt>
        <dd className="tabular-nums">{formatINR(total)}</dd>
      </div>
    </dl>
  );
}

async function PayslipDetailView({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const payslip = await getPayslip(user, id);
  if (!payslip) notFound();
  const canRead = hasPermission(user, "payroll:read");
  const activity = canRead ? await listEntityActivity("payroll", payslip.id) : [];
  const { earnings, deductions, totalEarningsPaise } = payslipLines(payslip);
  const monthLabel = formatMonthKey(payslip.month);
  const a = payslip.attendance;
  const backHref = canRead ? `/accounts/payroll?month=${payslip.month}` : "/accounts/payroll";

  return (
    <>
      <PageHeader
        back={{ href: backHref, label: canRead ? `${monthLabel} payroll` : "My payslips" }}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {payslip.employeeName} · {monthLabel}
            <EnumBadge value={payslip.status} labels={PAYSLIP_STATUS_LABELS} tones={PAYSLIP_STATUS_TONES} />
            {payslip.status === "approved" && (
              <EnumBadge value={payslip.paymentStatus} labels={SALARY_PAYMENT_STATUS_LABELS} tones={SALARY_PAYMENT_STATUS_TONES} />
            )}
          </span>
        }
        description={[payslip.payslipNumber, payslip.employeeCode, payslip.designation, payslip.department].filter(Boolean).join(" · ")}
        actions={
          <PayslipActions
            payslip={{
              id: payslip.id,
              status: payslip.status,
              employeeName: payslip.employeeName,
              netPaise: payslip.netPaise,
              duePaise: payslip.duePaise,
              hasPayments: payslip.payments.length > 0,
              monthLabel,
            }}
            adjustValues={{
              incentives: paiseToInput(payslip.incentivesPaise),
              bonus: paiseToInput(payslip.bonusPaise),
              extraDeductions: payslip.extraDeductions.map((d) => ({ name: d.name, amount: paiseToInput(d.amountPaise) })),
              notes: payslip.notes,
            }}
            can={{
              manage: hasPermission(user, "payroll:manage"),
              approve: hasPermission(user, "payroll:approve"),
              pay: hasPermission(user, "payroll:pay"),
            }}
            backHref={backHref}
          />
        }
      />

      {payslip.status === "cancelled" && (
        <div className="animate-fade-up flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>
            Cancelled{payslip.cancelledAt ? ` on ${formatDate(payslip.cancelledAt)}` : ""}: {payslip.cancelReason}
          </span>
        </div>
      )}

      <div className="stagger grid gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Earnings & deductions</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-6 md:grid-cols-2">
              <div>
                <p className="mb-2 text-xs font-medium tracking-wide uppercase">Earnings</p>
                <AmountRows rows={earnings} total={totalEarningsPaise} totalLabel="Total earnings" />
              </div>
              <div>
                <p className="mb-2 text-xs font-medium tracking-wide uppercase">Deductions</p>
                <AmountRows rows={deductions} total={payslip.totalDeductionsPaise} totalLabel="Total deductions" />
              </div>
              <div className="bg-primary/5 flex flex-wrap items-center justify-between gap-2 rounded-xl border p-4 md:col-span-2">
                <span className="text-muted-foreground text-sm">Net salary</span>
                <span className="text-2xl font-semibold tabular-nums">{formatINR(payslip.netPaise)}</span>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Attendance basis</CardTitle>
            </CardHeader>
            <CardContent>
              <DetailList
                columns={3}
                items={[
                  { label: "Working days", value: String(a.workingDays) },
                  { label: "Payable days", value: String(a.payableDays) },
                  { label: "Present", value: String(a.presentDays) },
                  { label: "Half days", value: String(a.halfDays) },
                  { label: "Absent", value: String(a.absentDays) },
                  { label: "Paid leave", value: String(a.paidLeaveDays) },
                  { label: "Unpaid leave", value: String(a.unpaidLeaveDays) },
                  { label: "Late arrivals", value: String(a.lateDays) },
                  { label: "Overtime", value: `${(a.overtimeMinutes / 60).toFixed(1)} h` },
                  { label: "Weekly offs / holidays", value: `${a.weeklyOffs} / ${a.holidays}` },
                  ...(a.notEmployedDays ? [{ label: "Days before joining / after exit", value: String(a.notEmployedDays) }] : []),
                ]}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Payments</CardTitle>
            </CardHeader>
            <CardContent>
              {payslip.payments.length === 0 ? (
                <p className="text-muted-foreground text-sm">{payslip.status === "approved" ? "No payments recorded yet." : "Payments can be recorded once the payslip is approved."}</p>
              ) : (
                <DataCard className="shadow-none">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-muted/40 hover:bg-muted/40">
                        <TableHead>Date</TableHead>
                        <TableHead>Method</TableHead>
                        <TableHead className="hidden sm:table-cell">Account</TableHead>
                        <TableHead className="text-right">Amount</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {payslip.payments.map((p) => (
                        <TableRow key={p.id}>
                          <TableCell className="whitespace-nowrap">{formatDate(p.paidAt)}</TableCell>
                          <TableCell>
                            {p.methodLabel}
                            {p.reference && <span className="text-muted-foreground block text-xs">Ref {p.reference}</span>}
                          </TableCell>
                          <TableCell className="text-muted-foreground hidden sm:table-cell">{p.accountName}</TableCell>
                          <TableCell className="text-right font-medium">{formatINR(p.amountPaise)}</TableCell>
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
              <CardTitle>Summary</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-2 text-sm">
              {[
                ["Gross earnings", payslip.grossEarningsPaise],
                ["Other deductions", payslip.otherDeductionsPaise],
                ["Advance recovery", payslip.advanceRecoveryPaise],
                ["Net salary", payslip.netPaise],
                ["Paid", payslip.paidPaise],
              ].map(([label, value]) => (
                <div key={label as string} className="flex justify-between gap-4">
                  <span className="text-muted-foreground">{label}</span>
                  <span className="font-medium tabular-nums">{formatINR(value as number)}</span>
                </div>
              ))}
              {payslip.status === "approved" && (
                <div className={cn("mt-1 flex justify-between gap-4 border-t pt-2 font-semibold", payslip.duePaise > 0 && "text-destructive")}>
                  <span>Due</span>
                  <span className="tabular-nums">{formatINR(payslip.duePaise)}</span>
                </div>
              )}
              {payslip.advanceRecoveries.length > 0 && (
                <ul className="text-muted-foreground mt-2 flex flex-col gap-1 border-t pt-2 text-xs">
                  {payslip.advanceRecoveries.map((r) => (
                    <li key={r.advanceId} className="flex justify-between gap-2">
                      {canRead ? (
                        <Link href={`/accounts/advances/${r.advanceId}`} className="hover:text-primary">
                          Advance {r.advanceNumber}
                        </Link>
                      ) : (
                        <span>Advance {r.advanceNumber}</span>
                      )}
                      <span className="tabular-nums">{formatINR(r.amountPaise)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Employee</CardTitle>
            </CardHeader>
            <CardContent>
              <DetailList
                columns={1}
                items={[
                  { label: "Joined", value: payslip.employee.joiningDate ? formatDate(payslip.employee.joiningDate) : null },
                  { label: "PAN", value: payslip.employee.pan },
                  { label: "Bank", value: [payslip.employee.bankName, payslip.employee.accountNumberMasked, payslip.employee.ifsc].filter(Boolean).join(" · ") },
                  { label: "Approved", value: payslip.approvedAt ? `${formatDateTime(payslip.approvedAt)}${payslip.approvedByName ? ` by ${payslip.approvedByName}` : ""}` : null },
                  { label: "Notes", value: payslip.notes },
                ]}
              />
            </CardContent>
          </Card>
          {canRead && (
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

export default function PayslipPage(props: PageProps<"/accounts/payroll/[id]">) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <PayslipDetailView params={props.params} />
    </Suspense>
  );
}
