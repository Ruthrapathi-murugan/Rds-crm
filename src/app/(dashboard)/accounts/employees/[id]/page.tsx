import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { CalendarCheck2, Mail, MapPin, Phone } from "lucide-react";
import { AccessDenied } from "@/components/common/access-denied";
import { ActivityTimeline } from "@/components/common/activity-timeline";
import { DetailList } from "@/components/common/detail-list";
import { PageHeader } from "@/components/common/page-header";
import { EnumBadge, StatusBadge } from "@/components/common/status-badge";
import { DetailSkeleton } from "@/components/data-table/table-skeleton";
import { EmployeeAvatar } from "@/components/hr/employee-avatar";
import { EmployeeDetailActions } from "@/components/hr/employee-detail-actions";
import { EmployeeDocuments } from "@/components/hr/employee-documents";
import { employeeFormValues } from "@/components/hr/employee-form-values";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireUser } from "@/lib/auth/current-user";
import { EMPLOYMENT_STATUS_LABELS, EMPLOYMENT_TYPE_LABELS } from "@/lib/constants";
import { formatMonthKey, monthKeyOf } from "@/lib/hr/calendar";
import { hasPermission } from "@/lib/permissions";
import { EMPLOYMENT_STATUS_TONES } from "@/lib/status-tones";
import { formatDate } from "@/lib/utils/date";
import { formatINR } from "@/lib/utils/money";
import { listEntityActivity } from "@/services/activity.service";
import { monthlyAttendanceSummaries } from "@/services/hr/attendance-summary";
import { employeeDepartments, getEmployee } from "@/services/hr/employee.service";

export const metadata: Metadata = { title: "Employee" };

function maskAccount(value: string) {
  return value.length > 4 ? `••••${value.slice(-4)}` : value;
}

async function EmployeeDetail({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!hasPermission(user, "hr:read")) return <AccessDenied />;
  const { id } = await params;
  const employee = await getEmployee(user, id);
  if (!employee) notFound();
  const month = monthKeyOf(new Date());
  const [activity, summaries, departments] = await Promise.all([
    listEntityActivity("employee", employee.id),
    monthlyAttendanceSummaries([employee.id], month),
    employeeDepartments(),
  ]);
  const attendance = summaries.get(employee.id);
  const canWrite = hasPermission(user, "hr:write");
  const canSeeBank = hasPermission(user, "payroll:read") || canWrite;
  const salary = employee.salary;

  return (
    <>
      <PageHeader
        back={{ href: "/accounts/employees", label: "Employees" }}
        title={
          <span className="flex flex-wrap items-center gap-3">
            <EmployeeAvatar name={employee.fullName} photoId={employee.photo?.id ?? null} className="size-11 text-sm" />
            {employee.fullName}
            <EnumBadge value={employee.status} labels={EMPLOYMENT_STATUS_LABELS} tones={EMPLOYMENT_STATUS_TONES} />
            {!employee.isActive && <StatusBadge tone="muted">Inactive</StatusBadge>}
          </span>
        }
        description={[employee.employeeCode, employee.designation, employee.department].filter(Boolean).join(" · ")}
        actions={
          <EmployeeDetailActions
            employee={{ id: employee.id, fullName: employee.fullName, isActive: employee.isActive }}
            formValues={employeeFormValues(employee)}
            photo={employee.photo}
            departments={departments}
            canWrite={canWrite}
            canEditSalary={hasPermission(user, "payroll:manage")}
          />
        }
      />

      <div className="stagger grid gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Employment</CardTitle>
            </CardHeader>
            <CardContent>
              <DetailList
                items={[
                  { label: "Employee ID", value: employee.employeeCode },
                  { label: "Employment type", value: EMPLOYMENT_TYPE_LABELS[employee.employmentType] },
                  { label: "Designation", value: employee.designation },
                  { label: "Department", value: employee.department },
                  { label: "Joining date", value: formatDate(employee.joiningDate) },
                  { label: "Exit date", value: employee.exitDate ? formatDate(employee.exitDate) : null },
                  { label: "CRM login", value: employee.userName ?? "Not linked" },
                  { label: "PAN", value: employee.pan },
                  { label: "Date of birth", value: employee.dateOfBirth ? formatDate(employee.dateOfBirth) : null },
                  { label: "Notes", value: employee.notes, wide: true },
                ]}
              />
            </CardContent>
          </Card>

          {salary && (
            <Card>
              <CardHeader>
                <CardTitle>Salary structure</CardTitle>
                <CardDescription>
                  {salary.current
                    ? `In force since ${formatDate(salary.current.effectiveFrom)}`
                    : "No salary set yet — edit the employee to add one."}
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-5">
                {salary.current && (
                  <div className="grid gap-4 sm:grid-cols-3">
                    <div className="rounded-xl border p-3">
                      <p className="text-muted-foreground text-xs">Basic</p>
                      <p className="text-lg font-semibold tabular-nums">{formatINR(salary.current.basicPaise)}</p>
                    </div>
                    <div className="rounded-xl border p-3">
                      <p className="text-muted-foreground text-xs">Gross (basic + allowances)</p>
                      <p className="text-lg font-semibold tabular-nums">{formatINR(salary.current.grossPaise)}</p>
                    </div>
                    <div className="rounded-xl border p-3">
                      <p className="text-muted-foreground text-xs">After fixed deductions</p>
                      <p className="text-lg font-semibold tabular-nums">{formatINR(salary.current.netFixedPaise)}</p>
                    </div>
                    {salary.current.allowances.length + salary.current.deductions.length > 0 && (
                      <ul className="flex flex-col gap-1 text-sm sm:col-span-3">
                        {salary.current.allowances.map((a) => (
                          <li key={`a-${a.name}`} className="flex justify-between gap-3">
                            <span className="text-muted-foreground">{a.name}</span>
                            <span className="tabular-nums">+ {formatINR(a.amountPaise)}</span>
                          </li>
                        ))}
                        {salary.current.deductions.map((d) => (
                          <li key={`d-${d.name}`} className="flex justify-between gap-3">
                            <span className="text-muted-foreground">{d.name}</span>
                            <span className="tabular-nums">− {formatINR(d.amountPaise)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
                {salary.history.length > 1 && (
                  <div className="overflow-x-auto rounded-xl border">
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-muted/40 hover:bg-muted/40">
                          <TableHead>Effective from</TableHead>
                          <TableHead className="text-right">Basic</TableHead>
                          <TableHead className="text-right">Gross</TableHead>
                          <TableHead className="hidden sm:table-cell">Set by</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {salary.history.map((s) => (
                          <TableRow key={s.id}>
                            <TableCell>{formatDate(s.effectiveFrom)}</TableCell>
                            <TableCell className="text-right tabular-nums">{formatINR(s.basicPaise)}</TableCell>
                            <TableCell className="text-right font-medium tabular-nums">{formatINR(s.grossPaise)}</TableCell>
                            <TableCell className="text-muted-foreground hidden sm:table-cell">{s.createdByName ?? "—"}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {attendance && (
            <Card>
              <CardHeader className="flex flex-row items-start justify-between gap-4">
                <div className="flex flex-col gap-1.5">
                  <CardTitle>Attendance — {formatMonthKey(month)}</CardTitle>
                  <CardDescription>{attendance.workingDays} working days this month</CardDescription>
                </div>
                <Button asChild variant="outline" size="sm">
                  <Link href={`/accounts/attendance?view=calendar&employee=${employee.id}&month=${month}`}>
                    <CalendarCheck2 className="size-4" aria-hidden="true" /> Calendar
                  </Link>
                </Button>
              </CardHeader>
              <CardContent>
                <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {[
                    ["Present", attendance.presentDays],
                    ["Absent", attendance.absentDays],
                    ["Leave", attendance.paidLeaveDays + attendance.unpaidLeaveDays],
                    ["Late days", attendance.lateDays],
                  ].map(([label, value]) => (
                    <div key={label} className="rounded-xl border p-3">
                      <dt className="text-muted-foreground text-xs">{label}</dt>
                      <dd className="text-lg font-semibold tabular-nums">{value}</dd>
                    </div>
                  ))}
                </dl>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Documents</CardTitle>
            </CardHeader>
            <CardContent>
              <EmployeeDocuments employeeId={employee.id} documents={employee.documents} canWrite={canWrite} />
            </CardContent>
          </Card>
        </div>

        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Contact</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 text-sm">
              <a href={`tel:${employee.mobile.replace(/\s/g, "")}`} className="hover:text-primary flex items-center gap-3">
                <Phone className="text-muted-foreground size-4" aria-hidden="true" /> {employee.mobile}
              </a>
              {employee.email && (
                <a href={`mailto:${employee.email}`} className="hover:text-primary flex items-center gap-3 break-all">
                  <Mail className="text-muted-foreground size-4 shrink-0" aria-hidden="true" /> {employee.email}
                </a>
              )}
              {(employee.address || employee.city) && (
                <p className="flex items-start gap-3">
                  <MapPin className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>{[employee.address, employee.city, [employee.state, employee.pincode].filter(Boolean).join(" ")].filter(Boolean).join(", ")}</span>
                </p>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Emergency contact</CardTitle>
            </CardHeader>
            <CardContent>
              <DetailList
                columns={1}
                items={[
                  { label: "Name", value: employee.emergencyContact.name },
                  { label: "Relationship", value: employee.emergencyContact.relationship },
                  { label: "Phone", value: employee.emergencyContact.phone },
                ]}
              />
            </CardContent>
          </Card>
          {canSeeBank && (
            <Card>
              <CardHeader>
                <CardTitle>Bank details</CardTitle>
              </CardHeader>
              <CardContent>
                <DetailList
                  columns={1}
                  items={[
                    { label: "Account holder", value: employee.bankDetails.accountHolderName },
                    { label: "Bank", value: [employee.bankDetails.bankName, employee.bankDetails.branch].filter(Boolean).join(", ") },
                    { label: "Account number", value: employee.bankDetails.accountNumber ? maskAccount(employee.bankDetails.accountNumber) : null },
                    { label: "IFSC", value: employee.bankDetails.ifsc },
                    { label: "UPI", value: employee.bankDetails.upiId },
                  ]}
                />
              </CardContent>
            </Card>
          )}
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

export default function EmployeePage(props: PageProps<"/accounts/employees/[id]">) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <EmployeeDetail params={props.params} />
    </Suspense>
  );
}
