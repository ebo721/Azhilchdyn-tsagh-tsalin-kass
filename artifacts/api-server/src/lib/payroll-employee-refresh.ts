import { and, asc, eq, gt, lte, sql } from "drizzle-orm";
import { db, employeesTable, payrollAttendanceSnapshotsTable, payrollMonthBalancesTable, payrollMonthClosuresTable } from "@workspace/db";
import { GetPayrollResponse, GetPayrollAdvanceResponse } from "@workspace/api-zod";
import { getPayrollAdvanceSummary, payrollSummaryTotals } from "./payroll-calc-helpers.js";
import { readMonthlyPayroll, rebaseLater } from "./payroll-balance-store.js";
import { assertPayrollOpeningAllows, latestPayrollOpening, PayrollOpeningConflict } from "./payroll-opening.js";
import { readSavedPayroll } from "./payroll-attendance-snapshot.js";
import { readPayrollRegister } from "./payroll-register.js";
import { nextMonth } from "./date-utils.js";
import { refreshApprovedAdvance } from "./payroll-advance-refresh.js";
import type { Tx } from "./route-shared.js";

/** Refresh one employee's payroll ledger & snapshot inside an already-locked transaction. */
export async function refreshEmployeePayrollInTx(tx: Tx, month: string, employeeId: number) {
  await tx.execute(sql`SET CONSTRAINTS payroll_employee_change IMMEDIATE`);
  await assertPayrollOpeningAllows(month, employeeId, tx);
  const [employee] = await tx.select().from(employeesTable).where(eq(employeesTable.id, employeeId));
  if (!employee) throw new PayrollOpeningConflict("Ажилтан олдсонгүй.");
  const baseline = await latestPayrollOpening(tx);
  const start = baseline ? nextMonth(baseline.month) : employee.joinedAt.slice(0, 7);
  if (!baseline && start !== month) {
    throw new PayrollOpeningConflict("Эхний өглөг/авлагын үлдэгдлийг баталгаажуулна уу. Өмнөх бүх сарын ирцийг автоматаар татахгүй.");
  }
  const [ledgers, snapshots, closures] = await Promise.all([
    tx.select().from(payrollMonthBalancesTable).where(and(gt(payrollMonthBalancesTable.month, baseline?.month ?? ""), lte(payrollMonthBalancesTable.month, month)))
      .orderBy(asc(payrollMonthBalancesTable.month)),
    tx.select().from(payrollAttendanceSnapshotsTable).where(and(gt(payrollAttendanceSnapshotsTable.month, baseline?.month ?? ""), lte(payrollAttendanceSnapshotsTable.month, month))),
    tx.select().from(payrollMonthClosuresTable).where(lte(payrollMonthClosuresTable.month, month)),
  ]);
  if (closures.some(c => c.month === month)) throw new PayrollOpeningConflict("Цалингийн сар хаалттай. Админ эхлээд дахин нээнэ үү.");
  for (let m = start; m <= month; m = nextMonth(m)) {
    if (closures.some(c => c.month === m)) continue;
    const ledger = ledgers.find(l => l.month === m);
    // Moving the joined date forward can invalidate an already saved earlier
    // month. Repair that employee's dirty entry before reading the next opening
    // balance, even though no new earnings are eligible before employment.
    // The calculation still preserves recorded payments and prior debt.
    if (employee.joinedAt.slice(0, 7) > m && !ledger?.dirtyEmployeeIds.includes(employeeId)) continue;
    const old = snapshots.find(s => s.month === m);
    const saved = old ? GetPayrollResponse.parse(old.payroll) : undefined;
    const savedLine = saved?.lines.find(l => l.employeeId === employeeId && l.calculationReady !== false);
    if (m !== month && ledger?.lines.some(l => l.employeeId === employeeId) && !ledger.dirtyEmployeeIds.includes(employeeId)) continue;
    // An explicit pull must recalculate the selected month even if attendance
    // is unchanged (for example, after a payroll tax rule changes). Earlier
    // months still reuse saved earnings unless their source data is dirty.
    const financialOnly = m !== month
      && Boolean(savedLine && ledger && !ledger.earningsDirtyEmployeeIds.includes(employeeId));
    const advance = GetPayrollAdvanceResponse.parse(financialOnly && old
      ? old.advance : await getPayrollAdvanceSummary(m, tx, { ignoreApproval: true, employeeId }));
    if (m === month) await refreshApprovedAdvance(tx, m, advance.lines, employeeId);
    let payroll;
    if (financialOnly) {
      const live = await readSavedPayroll(m, tx);
      const line = live.lines.find(l => l.employeeId === employeeId)!;
      const entries = [...ledger!.lines.filter(l => l.employeeId !== employeeId), {
        employeeId, movement: Math.round((line.gross - line.deductions - line.paidAmount) * 100) / 100,
        balanceAmount: line.balanceAmount,
      }];
      const pending = ledger!.dirtyEmployeeIds.filter(id => id !== employeeId);
      await tx.update(payrollMonthBalancesTable).set({
        lines: entries, dirty: pending.length > 0, dirtyEmployeeIds: pending, updatedAt: new Date(),
      }).where(eq(payrollMonthBalancesTable.month, m));
      await rebaseLater(tx, m, entries);
      payroll = { ...live, lines: [line] };
    } else {
      payroll = await readMonthlyPayroll(m, tx, employeeId);
    }
    const lines = [...(saved?.lines ?? []).filter(l => l.employeeId !== employeeId),
      ...payroll.lines.map(l => ({ ...l, calculationReady: true, attendanceNeedsRefresh: false, refreshMonths: [] }))];
    const oldAdvance = old ? GetPayrollAdvanceResponse.parse(old.advance) : undefined;
    const advanceLines = [...(oldAdvance?.lines ?? []).filter(l => l.employeeId !== employeeId),
      ...advance.lines.filter(l => l.employeeId === employeeId)];
    const mergedPayroll = { ...payroll, lines, ...payrollSummaryTotals(lines) };
    const mergedAdvance = { ...advance, lines: advanceLines, totalAmount: advanceLines.reduce((n, l) => n + l.advanceAmount, 0) };
    const pulledAt = financialOnly && old ? old.pulledAt : new Date();
    await tx.insert(payrollAttendanceSnapshotsTable).values({ month: m, payroll: mergedPayroll, advance: mergedAdvance, pulledAt })
      .onConflictDoUpdate({ target: payrollAttendanceSnapshotsTable.month, set: { payroll: mergedPayroll, advance: mergedAdvance, pulledAt } });
  }
}

/** The source lock serializes individual updates and preserves all other employee lines. */
export async function refreshEmployeePayroll(month: string, employeeId: number) {
  return db.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(20260919)`);
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('payroll-month-balances'))`);
    await refreshEmployeePayrollInTx(tx, month, employeeId);
    return {
      payroll: await readPayrollRegister(month, tx),
      advance: GetPayrollAdvanceResponse.parse(await getPayrollAdvanceSummary(month, tx, { savedOnly: true })),
    };
  });
}
