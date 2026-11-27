import type { PayslipDetail } from "@/services/hr/payroll.service";

/** Earnings and deductions rows shown on the payslip (screen and PDF). */
export function payslipLines(p: PayslipDetail) {
  const earnings = [
    { label: "Basic salary", amountPaise: p.basicPaise },
    ...p.allowances.map((a) => ({ label: a.name, amountPaise: a.amountPaise })),
    { label: "Incentives", amountPaise: p.incentivesPaise },
    { label: "Bonus", amountPaise: p.bonusPaise },
    { label: "Overtime", amountPaise: p.overtimePaise },
  ].filter((r) => r.amountPaise > 0);
  const deductions = [
    { label: "Loss of pay — attendance", amountPaise: p.attendanceDeductionPaise },
    { label: "Loss of pay — unpaid leave", amountPaise: p.leaveDeductionPaise },
    ...p.otherDeductions.map((d) => ({ label: d.name, amountPaise: d.amountPaise })),
    { label: "Salary advance recovery", amountPaise: p.advanceRecoveryPaise },
  ].filter((r) => r.amountPaise > 0);
  const totalEarningsPaise = p.basicPaise + p.allowancesPaise + p.incentivesPaise + p.bonusPaise + p.overtimePaise;
  return { earnings, deductions, totalEarningsPaise };
}
