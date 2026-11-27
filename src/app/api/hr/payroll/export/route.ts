import { apiRoute } from "@/lib/api/handler";
import { PAYSLIP_STATUS_LABELS, SALARY_PAYMENT_STATUS_LABELS } from "@/lib/constants";
import { BadRequestError } from "@/lib/errors";
import { formatMonthKey, isMonthKey } from "@/lib/hr/calendar";
import { formatINR, sumPaise } from "@/lib/utils/money";
import { exportTable, parseExportFormat } from "@/services/export.service";
import { payrollReportRows } from "@/services/hr/payroll.service";

/** Monthly payroll report: /api/hr/payroll/export?month=2026-11&format=csv|xlsx|pdf */
export const GET = apiRoute({ permission: "payroll:read" }, async ({ req }) => {
  const month = req.nextUrl.searchParams.get("month");
  if (!isMonthKey(month)) throw new BadRequestError("Choose a month.");
  const rows = await payrollReportRows(month);
  const total = (pick: (r: (typeof rows)[number]) => number) => sumPaise(rows.map(pick));
  return exportTable(parseExportFormat(req.nextUrl.searchParams.get("format")), {
    filename: `payroll_${month}`,
    title: `Payroll — ${formatMonthKey(month)}`,
    subtitle: `${rows.length} payslip${rows.length === 1 ? "" : "s"}`,
    summary: [
      { label: "Gross earnings", value: formatINR(total((r) => r.grossEarningsPaise)) },
      { label: "Net salary", value: formatINR(total((r) => r.netPaise)) },
      { label: "Paid", value: formatINR(total((r) => r.paidPaise)) },
      { label: "Pending", value: formatINR(total((r) => r.duePaise)) },
    ],
    columns: [
      { header: "Code" },
      { header: "Employee", width: 2 },
      { header: "Department" },
      { header: "Payable days", kind: "number" },
      { header: "Basic", kind: "money" },
      { header: "Allowances", kind: "money" },
      { header: "Incentives + bonus", kind: "money" },
      { header: "Overtime", kind: "money" },
      { header: "Attendance & leave ded.", kind: "money" },
      { header: "Other deductions", kind: "money" },
      { header: "Advance recovery", kind: "money" },
      { header: "Gross", kind: "money" },
      { header: "Net", kind: "money" },
      { header: "Paid", kind: "money" },
      { header: "Status" },
    ],
    rows: [
      ...rows.map((r) => [
        r.employeeCode,
        r.employeeName,
        r.department,
        r.payableDays,
        r.basicPaise,
        r.allowancesPaise,
        r.incentivesPaise + r.bonusPaise,
        r.overtimePaise,
        r.attendanceDeductionPaise + r.leaveDeductionPaise,
        r.otherDeductionsPaise,
        r.advanceRecoveryPaise,
        r.grossEarningsPaise,
        r.netPaise,
        r.paidPaise,
        r.status === "approved" ? SALARY_PAYMENT_STATUS_LABELS[r.paymentStatus] : PAYSLIP_STATUS_LABELS[r.status],
      ]),
      {
        emphasis: "total" as const,
        cells: [
          "",
          "Total",
          "",
          null,
          total((r) => r.basicPaise),
          total((r) => r.allowancesPaise),
          total((r) => r.incentivesPaise + r.bonusPaise),
          total((r) => r.overtimePaise),
          total((r) => r.attendanceDeductionPaise + r.leaveDeductionPaise),
          total((r) => r.otherDeductionsPaise),
          total((r) => r.advanceRecoveryPaise),
          total((r) => r.grossEarningsPaise),
          total((r) => r.netPaise),
          total((r) => r.paidPaise),
          "",
        ],
      },
    ],
  });
});
