import type { Metadata } from "next";
import { Suspense } from "react";
import { CalendarCheck2, CalendarX2, Clock, History, UserCheck, Users } from "lucide-react";
import { AccessDenied } from "@/components/common/access-denied";
import { EmptyState } from "@/components/common/empty-state";
import { MonthPicker } from "@/components/common/month-picker";
import { PageHeader } from "@/components/common/page-header";
import { StatCard } from "@/components/common/stat-card";
import { EnumBadge, StatusBadge } from "@/components/common/status-badge";
import { DataCard } from "@/components/data-table/data-card";
import { ListPagination } from "@/components/data-table/list-pagination";
import { ListToolbar } from "@/components/data-table/list-toolbar";
import { ListBody, ListView } from "@/components/data-table/list-view";
import { CardsSkeleton, TableSkeleton } from "@/components/data-table/table-skeleton";
import { AttendanceCalendar } from "@/components/hr/attendance-calendar";
import { AttendanceRegister } from "@/components/hr/attendance-register";
import { CheckInCard } from "@/components/hr/check-in-card";
import { UrlDateInput, UrlSelect } from "@/components/hr/url-controls";
import { ViewTabs } from "@/components/hr/view-tabs";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireUser } from "@/lib/auth/current-user";
import { ATTENDANCE_STATUS_LABELS, ATTENDANCE_STATUSES, optionsOf } from "@/lib/constants";
import type { AttendanceMonthSummary } from "@/lib/hr/attendance-calc";
import { dayKeyOf, formatMonthKey, isMonthKey, monthKeyOf } from "@/lib/hr/calendar";
import { enumParam, firstParam, parseListParams, type SearchParamsRecord } from "@/lib/list-params";
import { hasPermission } from "@/lib/permissions";
import { ATTENDANCE_STATUS_TONES } from "@/lib/status-tones";
import { cn } from "@/lib/utils";
import { formatDate, formatTime } from "@/lib/utils/date";
import {
  attendanceHistory,
  dailyRegister,
  employeeAttendanceMonth,
  monthlyAttendanceReport,
  todayAttendance,
  todayCounts,
} from "@/services/hr/attendance.service";
import { getOwnEmployee } from "@/services/hr/employee-access";
import { employeeOptions } from "@/services/hr/employee.service";

export const metadata: Metadata = { title: "Attendance" };

const MANAGER_VIEWS = [
  { value: "register", label: "Daily register" },
  { value: "calendar", label: "Employee calendar" },
  { value: "report", label: "Monthly report" },
  { value: "history", label: "History" },
  { value: "me", label: "My attendance" },
] as const;
const STAFF_VIEWS = [
  { value: "me", label: "My attendance" },
  { value: "history", label: "History" },
] as const;
type View = (typeof MANAGER_VIEWS)[number]["value"];

const hours = (minutes: number) => `${(minutes / 60).toFixed(1)} h`;

function SummaryCards({ summary }: { summary: AttendanceMonthSummary }) {
  return (
    <div className="stagger grid grid-cols-2 gap-4 lg:grid-cols-4">
      <StatCard label="Present days" value={summary.presentDays} icon={UserCheck} accent="success" hint={`of ${summary.workingDays} working days`} />
      <StatCard
        label="Absent days"
        value={summary.absentDays}
        icon={CalendarX2}
        accent={summary.absentDays ? "danger" : "info"}
        hint={summary.halfDays ? `+ ${summary.halfDays} half day(s)` : summary.unmarkedDays ? `${summary.unmarkedDays} not marked` : undefined}
      />
      <StatCard
        label="Leave days"
        value={summary.paidLeaveDays + summary.unpaidLeaveDays}
        icon={CalendarCheck2}
        accent="info"
        hint={summary.unpaidLeaveDays ? `${summary.unpaidLeaveDays} unpaid` : "All paid leave"}
      />
      <StatCard label="Late days" value={summary.lateDays} icon={Clock} accent={summary.lateDays ? "warning" : "info"} hint={`Overtime ${hours(summary.overtimeMinutes)}`} />
    </div>
  );
}

async function MyAttendance({ month }: { month: string }) {
  const user = await requireUser();
  const [today, own] = await Promise.all([todayAttendance(user), getOwnEmployee(user)]);
  if (!own) {
    return <CheckInCard today={today} />;
  }
  const data = await employeeAttendanceMonth(user, own.id, month);
  return (
    <div className="flex flex-col gap-6">
      <CheckInCard today={today} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{formatMonthKey(month)}</h2>
        <MonthPicker month={month} max={monthKeyOf(new Date())} />
      </div>
      <SummaryCards summary={data.summary} />
      <Card>
        <CardContent>
          <AttendanceCalendar days={data.days} />
        </CardContent>
      </Card>
    </div>
  );
}

async function Register({ dayKey }: { dayKey: string }) {
  const user = await requireUser();
  const todayKey = dayKeyOf(new Date());
  const [register, counts] = await Promise.all([dailyRegister(user, dayKey), dayKey === todayKey ? todayCounts() : Promise.resolve(null)]);
  const present = register.counts.present + register.counts.half_day;
  return (
    <div className="flex flex-col gap-6">
      <div className="stagger grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="On the register" value={register.rows.length} icon={Users} />
        <StatCard label="Present" value={present} icon={UserCheck} accent="success" hint={register.counts.half_day ? `${register.counts.half_day} half day` : undefined} />
        <StatCard label="On leave" value={register.counts.leave} icon={CalendarCheck2} accent="info" />
        <StatCard
          label="Absent / not marked"
          value={register.counts.absent + register.unmarked}
          icon={CalendarX2}
          accent={register.counts.absent + register.unmarked ? "warning" : "info"}
          hint={counts ? `${counts.unmarked} not marked yet today` : `${register.unmarked} not marked`}
        />
      </div>
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex flex-col gap-1.5">
            <CardTitle>Register for {formatDate(dayKey)}</CardTitle>
            <CardDescription>
              {register.kind === "holiday" ? `Holiday — ${register.holidayName}` : register.kind === "weekly_off" ? "Weekly off" : "Working day"}
              {" · "}Corrections need a reason and are kept in each record&apos;s history.
            </CardDescription>
          </div>
          <UrlDateInput param="date" value={dayKey} max={todayKey} label="Register date" />
        </CardHeader>
        <CardContent>
          {register.rows.length === 0 ? (
            <EmptyState icon={Users} title="No employees on the register" description="Add employees in Employee Management first." />
          ) : (
            <AttendanceRegister dayKey={dayKey} rows={register.rows} dayKind={register.kind} editable={dayKey <= todayKey} />
          )}
        </CardContent>
      </Card>
    </div>
  );
}

async function EmployeeCalendar({ employeeId, month }: { employeeId: string | null; month: string }) {
  const user = await requireUser();
  const options = await employeeOptions("", true);
  const selected = employeeId && options.some((o) => o.value === employeeId) ? employeeId : (options[0]?.value ?? null);
  if (!selected) return <EmptyState icon={Users} title="No employees yet" />;
  const data = await employeeAttendanceMonth(user, selected, month);
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <UrlSelect param="employee" value={selected} options={options} label="Employee" />
        <MonthPicker month={month} max={monthKeyOf(new Date())} />
      </div>
      <SummaryCards summary={data.summary} />
      <Card>
        <CardHeader>
          <CardTitle>
            {data.employee.fullName} · {formatMonthKey(month)}
          </CardTitle>
          <CardDescription>
            {data.employee.employeeCode} · {data.employee.designation}. Click a day to open its register.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <AttendanceCalendar days={data.days} registerHref={(key) => `/accounts/attendance?view=register&date=${key}`} />
        </CardContent>
      </Card>
    </div>
  );
}

async function MonthlyReport({ month }: { month: string }) {
  const user = await requireUser();
  const rows = await monthlyAttendanceReport(user, month);
  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex flex-col gap-1.5">
          <CardTitle>Employee-wise attendance — {formatMonthKey(month)}</CardTitle>
          <CardDescription>Unmarked working days that have passed count as absent. Half days count as ½.</CardDescription>
        </div>
        <MonthPicker month={month} max={monthKeyOf(new Date())} />
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <EmptyState icon={Users} title="No employees in this month" />
        ) : (
          <DataCard className="shadow-none">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead>Employee</TableHead>
                  <TableHead className="text-right">Working</TableHead>
                  <TableHead className="text-right">Present</TableHead>
                  <TableHead className="text-right">Absent</TableHead>
                  <TableHead className="hidden text-right sm:table-cell">Half days</TableHead>
                  <TableHead className="hidden text-right md:table-cell">Leave (paid / unpaid)</TableHead>
                  <TableHead className="hidden text-right lg:table-cell">Late</TableHead>
                  <TableHead className="hidden text-right lg:table-cell">Overtime</TableHead>
                  <TableHead className="text-right">Payable days</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.employeeId}>
                    <TableCell>
                      <a href={`/accounts/attendance?view=calendar&employee=${r.employeeId}&month=${month}`} className="hover:text-primary font-medium">
                        {r.fullName}
                      </a>
                      <span className="text-muted-foreground block text-xs">
                        {r.employeeCode} · {r.department}
                      </span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{r.summary.workingDays}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.summary.presentDays}</TableCell>
                    <TableCell className={cn("text-right tabular-nums", r.summary.absentDays > 0 && "text-destructive")}>{r.summary.absentDays}</TableCell>
                    <TableCell className="hidden text-right tabular-nums sm:table-cell">{r.summary.halfDays}</TableCell>
                    <TableCell className="hidden text-right tabular-nums md:table-cell">
                      {r.summary.paidLeaveDays} / {r.summary.unpaidLeaveDays}
                    </TableCell>
                    <TableCell className="hidden text-right tabular-nums lg:table-cell">{r.summary.lateDays}</TableCell>
                    <TableCell className="hidden text-right tabular-nums lg:table-cell">{hours(r.summary.overtimeMinutes)}</TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">{r.summary.payableDays}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </DataCard>
        )}
      </CardContent>
    </Card>
  );
}

async function HistoryList({ sp, manage }: { sp: SearchParamsRecord; manage: boolean }) {
  const user = await requireUser();
  if (!manage && !(await getOwnEmployee(user))) {
    return <EmptyState icon={History} title="No employee record linked" description="Ask HR to link your login to your employee record." />;
  }
  const params = parseListParams(sp, { sortable: ["date"] as const, defaultSort: "date", defaultPageSize: 30 });
  const filters = {
    employee: manage ? firstParam(sp, "employee") : undefined,
    status: enumParam(sp, "status", ATTENDANCE_STATUSES),
    corrected: firstParam(sp, "corrected") === "1",
  };
  const [result, employees] = await Promise.all([attendanceHistory(user, params, filters), manage ? employeeOptions("", true) : Promise.resolve([])]);
  return (
    <ListView defaultSort="date">
      <ListToolbar
        searchPlaceholder={manage ? "Search employee name or ID…" : "Search notes…"}
        filters={[
          ...(manage ? [{ key: "employee", label: "Employees", options: employees.map((e) => ({ value: e.value, label: e.label })) }] : []),
          { key: "status", label: "Statuses", options: optionsOf(ATTENDANCE_STATUSES, ATTENDANCE_STATUS_LABELS) },
          { key: "corrected", label: "Records", options: [{ value: "1", label: "Corrected records only" }] },
        ]}
      />
      <ListBody>
        <DataCard>
          {result.rows.length === 0 ? (
            <EmptyState icon={History} title="No attendance records" />
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead>Date</TableHead>
                  {manage && <TableHead>Employee</TableHead>}
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden sm:table-cell">In / out</TableHead>
                  <TableHead className="hidden md:table-cell">Worked</TableHead>
                  <TableHead className="hidden lg:table-cell">Notes</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {result.rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="whitespace-nowrap">{formatDate(r.date)}</TableCell>
                    {manage && (
                      <TableCell>
                        {r.employeeName}
                        <span className="text-muted-foreground block text-xs">{r.employeeCode}</span>
                      </TableCell>
                    )}
                    <TableCell>
                      <span className="flex flex-wrap gap-1.5">
                        <EnumBadge value={r.status} labels={ATTENDANCE_STATUS_LABELS} tones={ATTENDANCE_STATUS_TONES} />
                        {r.lateMinutes > 0 && <StatusBadge tone="warning">{r.lateMinutes} min late</StatusBadge>}
                      </span>
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap tabular-nums sm:table-cell">
                      {r.checkInAt ? formatTime(r.checkInAt) : "—"} – {r.checkOutAt ? formatTime(r.checkOutAt) : "—"}
                    </TableCell>
                    <TableCell className="hidden tabular-nums md:table-cell">
                      {r.workedMinutes ? hours(r.workedMinutes) : "—"}
                      {r.overtimeMinutes > 0 && <span className="text-muted-foreground block text-xs">{hours(r.overtimeMinutes)} OT</span>}
                    </TableCell>
                    <TableCell className="text-muted-foreground hidden max-w-72 text-xs lg:table-cell">
                      {r.notes}
                      {r.corrections.map((c) => (
                        <span key={c.at} className="block">
                          Corrected by {c.byName} on {formatDate(c.at)}: {c.reason}
                        </span>
                      ))}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </DataCard>
      </ListBody>
      {result.total > 0 && <ListPagination page={result.page} pageCount={result.pageCount} pageSize={result.pageSize} total={result.total} noun="records" />}
    </ListView>
  );
}

async function AttendanceContent({ searchParams }: { searchParams: Promise<SearchParamsRecord> }) {
  const user = await requireUser();
  const manage = hasPermission(user, "attendance:manage");
  const sp = await searchParams;
  const now = new Date();
  const views = manage ? MANAGER_VIEWS : STAFF_VIEWS;
  const requested = firstParam(sp, "view");
  const view: View = views.some((v) => v.value === requested) ? (requested as View) : manage ? "register" : "me";
  const monthParam = firstParam(sp, "month");
  const month = isMonthKey(monthParam) ? monthParam : monthKeyOf(now);
  const dateParam = firstParam(sp, "date");
  const dayKey = dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : dayKeyOf(now);
  if (!manage && view !== "me" && view !== "history") return <AccessDenied />;

  return (
    <div className="flex flex-col gap-6">
      <ViewTabs label="Attendance views" active={view} items={views.map((v) => ({ value: v.value, label: v.label, href: `/accounts/attendance?view=${v.value}` }))} />
      {view === "me" && <MyAttendance month={month} />}
      {view === "register" && <Register dayKey={dayKey} />}
      {view === "calendar" && <EmployeeCalendar employeeId={firstParam(sp, "employee") ?? null} month={month} />}
      {view === "report" && <MonthlyReport month={month} />}
      {view === "history" && <HistoryList sp={sp} manage={manage} />}
    </div>
  );
}

export default function AttendancePage(props: PageProps<"/accounts/attendance">) {
  return (
    <>
      <PageHeader
        title="Attendance Management"
        description="Check-in and check-out, daily register, monthly calendar and attendance reports."
      />
      <Suspense
        fallback={
          <div className="flex flex-col gap-6">
            <CardsSkeleton />
            <TableSkeleton columns={5} toolbar={false} />
          </div>
        }
      >
        <AttendanceContent searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
