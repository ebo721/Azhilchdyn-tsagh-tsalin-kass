import assert from "node:assert/strict";
import { test } from "node:test";
import type { employeesTable, employeeSalaryHistoryTable, attendanceTable, PublicHolidayOverride } from "@workspace/db";
import { automaticHolidays, resolveHolidays, paidHolidayDates, weekdayPublicHolidayDates, type Holiday } from "./public-holidays.js";
import { calculatePayrollMonth, calculatePayrollAdvanceLine } from "./payroll-calc-helpers.js";
import { defaultPayrollSchedule, weekdayDatesBetween } from "./route-shared.js";

const epoch = new Date(0);
const employee: typeof employeesTable.$inferSelect = {
  id: 1, name: "Holiday fixture", role: "Test", phone: "", bankAccountNumber: "", socialInsuranceProfile: null,
  employeeType: "office", salaryType: "monthly", baseSalary: 2_200_000, socialInsuranceSalary: 2_200_000, socialInsuranceMode: "prorated",
  payrollTaxExempt: false, fullSalaryRegardlessAttendance: false, payFrequency: "twice",
  monthlyExpectedWorkDays: 22, status: "active", joinedAt: "2026-01-01", inactiveAt: null,
};
function history(e = employee): typeof employeeSalaryHistoryTable.$inferSelect {
  return { ...e, id: 1, employeeId: e.id, effectiveFrom: e.joinedAt, createdAt: epoch };
}
const holiday = (date: string, changes: Partial<Holiday> = {}): Holiday => ({
  id: `${date}-fixture`, date, name: "Test holiday", enabled: true,
  officeRest: true, shiftRest: true, fiveTwoRest: true, source: "custom", overridden: true, ...changes,
});
const record = (date: string, status = "present"): typeof attendanceTable.$inferSelect => ({
  id: Number(date.slice(-2)), employeeId: 1, date, clockIn: "08:00", clockOut: "16:00", hours: 8, status, createdAt: epoch,
});
const schedule = { ...defaultPayrollSchedule, id: 1, effectiveFromMonth: "0001-01", updatedAt: epoch };
function calculate(e = employee, holidays: Holiday[] = [], records: ReturnType<typeof record>[] = [], rows = [history(e)]) {
  return calculatePayrollMonth("2026-10", {
    allEmployees: [e], salaryHistory: rows, holidays, records, allAdjustments: [], allAdvanceApprovals: [],
  }, schedule).lines[0];
}
test("Mongolian lunar dates differ by year and are not Chinese new year", () => {
  const date = (year: number, suffix: string) => automaticHolidays(year).find(h => h.id.endsWith(suffix))!.date;
  assert.equal(date(2025, "tsagaan-sar-1"), "2025-03-01");
  assert.equal(date(2026, "tsagaan-sar-1"), "2026-02-18");
  assert.equal(date(2026, "tsagaan-sar-3"), "2026-02-20");
  assert.equal(date(2026, "buddha-day"), "2026-05-31");
  assert.equal(date(2026, "chinggis-day"), "2026-11-10");
  assert.equal(date(2027, "tsagaan-sar-1"), "2027-02-07");
  assert.equal(automaticHolidays(2026).filter(h => h.id.includes("naadam")).length, 6);
  assert.equal(automaticHolidays(2026).length, 16);
  assert.throws(() => automaticHolidays(2101));
});
test("dates stay civil-day stable across host time zones", () => {
  const saved = process.env.TZ;
  try {
    process.env.TZ = "Pacific/Honolulu"; const west = automaticHolidays(2026);
    process.env.TZ = "Asia/Ulaanbaatar"; assert.deepEqual(automaticHolidays(2026), west);
  } finally { process.env.TZ = saved; }
});
test("saved dates are year-specific; rest policies inherit without replacing later overrides", () => {
  const override: PublicHolidayOverride = { ...holiday("2026-02-19"), id: "2026-tsagaan-sar-1", shiftRest: false, updatedAt: epoch };
  const later = { ...override, id: "2028-tsagaan-sar-1", date: "2028-02-26", shiftRest: true };
  assert.equal(resolveHolidays(2026, [override]).find(h => h.id === override.id)!.date, "2026-02-19");
  const next = resolveHolidays(2027, [override, later]).find(h => h.id === "2027-tsagaan-sar-1")!;
  assert.equal(next.date, "2027-02-07"); assert.equal(next.shiftRest, false);
  assert.equal(resolveHolidays(2028, [override, later]).find(h => h.id === later.id)!.shiftRest, true);
});
test("office and 5/2 rest preserve a full monthly salary without fake attendance", () => {
  for (const employeeType of ["office", "five_two"]) {
    const e = { ...employee, employeeType };
    const rest = holiday("2026-10-01");
    const worked = weekdayDatesBetween("2026-10-01", "2026-10-31").filter(d => d !== rest.date).map(d => record(d));
    const line = calculate(e, [rest], worked);
    assert.equal(line.gross, 2_200_000); assert.equal(line.daysWorked, 21); assert.equal(line.hours, 168);
    assert.equal(line.socialInsuranceSalary, 2_200_000);
    assert.equal(line.socialInsurance, 253_000);
  }
});
test("weekday public holidays reduce non-shift expected workdays and daily divisor, ignoring weekend overlaps and shift staff", () => {
  // 2026-11 has 21 weekdays; 3 holidays with 1 on a Saturday (2026-11-14) leaves 19 expected workdays.
  const novHolidays = [holiday("2026-11-10"), holiday("2026-11-14"), holiday("2026-11-26")];
  assert.deepEqual(weekdayPublicHolidayDates(novHolidays, "2026-11-01", "2026-11-30"), ["2026-11-10", "2026-11-26"]);
  const e = { ...employee, baseSalary: 1_900_000, socialInsuranceSalary: 1_900_000 };
  const worked = weekdayDatesBetween("2026-11-01", "2026-11-30")
    .filter(d => d !== "2026-11-10" && d !== "2026-11-26")
    .map(d => record(d));
  assert.equal(worked.length, 19);
  const fullMonth = calculatePayrollMonth("2026-11", {
    allEmployees: [e], salaryHistory: [history(e)], holidays: novHolidays, records: worked,
    allAdjustments: [], allAdvanceApprovals: [],
  }, schedule).lines[0];
  assert.equal(fullMonth.gross, 1_900_000);
  assert.equal(fullMonth.socialInsuranceSalary, 1_900_000);
  const oneMissed = calculatePayrollMonth("2026-11", {
    allEmployees: [e], salaryHistory: [history(e)], holidays: novHolidays, records: worked.slice(1),
    allAdjustments: [], allAdvanceApprovals: [],
  }, schedule).lines[0];
  assert.equal(oneMissed.gross, 1_800_000);
  assert.equal(oneMissed.socialInsuranceSalary, 1_800_000);
  const noWork = calculatePayrollMonth("2026-11", {
    allEmployees: [e], salaryHistory: [history(e)], holidays: novHolidays, records: [],
    allAdjustments: [], allAdvanceApprovals: [],
  }, schedule).lines[0];
  assert.equal(noWork.gross, 0);
  assert.equal(noWork.socialInsuranceSalary, 0);
});
test("office holiday work adds one holiday-adjusted daily share while duplicate holidays add no further credits", () => {
  const rests = [holiday("2026-10-01"), holiday("2026-10-01", { id: "other" })];
  const e21 = { ...employee, baseSalary: 2_100_000, socialInsuranceSalary: 2_100_000 };
  for (const employeeType of ["office", "five_two"]) {
    const e = { ...e21, employeeType };
    assert.equal(calculate(e, rests).gross, 0);
    const line = calculate(e, rests, [record("2026-10-01")]);
    assert.equal(line.gross, 100_000);
    assert.equal(line.socialInsuranceSalary, 100_000);
    assert.equal(line.daysWorked, 1);
  }
  const shift = { ...employee, employeeType: "shift" };
  assert.equal(calculate(shift, rests).gross, 100_000);
  assert.equal(calculate(shift, rests, [record("2026-10-01")]).gross, 100_000);
});
test("working all 22 office weekdays including a weekday holiday earns 22/21 of monthly salary", () => {
  const e21 = { ...employee, baseSalary: 2_100_000, socialInsuranceSalary: 2_100_000 };
  const records = weekdayDatesBetween("2026-10-01", "2026-10-31").map(date => record(date));
  const line = calculate(e21, [holiday("2026-10-01")], records);
  assert.equal(line.gross, 2_200_000);
  assert.equal(line.socialInsuranceSalary, 2_200_000);
  assert.equal(line.socialInsurance, 253_000);
  assert.equal(line.daysWorked, 22);
  assert.equal(line.hours, 176);
});
test("absent or leave on a weekday holiday earns nothing; disabled holiday keeps full weekday denominator", () => {
  const e21 = { ...employee, baseSalary: 2_100_000, socialInsuranceSalary: 2_100_000 };
  for (const status of ["absent", "leave"]) {
    assert.equal(calculate(e21, [holiday("2026-10-01")], [record("2026-10-01", status)]).gross, 0);
  }
  assert.equal(calculate(e21, [holiday("2026-10-01")], [record("2026-10-01", "late")]).gross, 100_000);
  const disabledLine = calculate(employee, [holiday("2026-10-01", { enabled: false })], [record("2026-10-01")]);
  assert.equal(disabledLine.gross, 100_000);
  assert.equal(disabledLine.socialInsuranceSalary, 100_000);
});
test("a holiday on a weekend earns ordinary weekend work without an extra rest credit", () => {
  const line = calculate(employee, [holiday("2026-10-03")], [record("2026-10-03")]);
  assert.equal(line.gross, 100_000);
  assert.equal(line.socialInsuranceSalary, 100_000);
});
test("office holiday work uses dated rates and preserves fixed insurance bases", () => {
  const e21 = { ...employee, baseSalary: 2_100_000, socialInsuranceSalary: 2_100_000 };
  const updated = { ...history(e21), id: 2, effectiveFrom: "2026-10-15", baseSalary: 4_200_000,
    socialInsuranceSalary: 4_200_000 };
  const line = calculate(e21, [holiday("2026-10-15")], [record("2026-10-15")], [history(e21), updated]);
  assert.equal(line.gross, 200_000);
  assert.equal(line.socialInsuranceSalary, 200_000);
  const fixed = { ...e21, socialInsuranceSalary: 792_000, socialInsuranceMode: "fixed" };
  assert.equal(calculate(fixed, [holiday("2026-10-01")], [record("2026-10-01")]).socialInsuranceSalary, 792_000);
});
test("shift rest and disabled holidays stay independent; weekends are not substituted", () => {
  const rest = holiday("2026-10-01", { officeRest: false, shiftRest: false });
  assert.equal(calculate(employee, [rest]).gross, 0);
  assert.equal(calculate({ ...employee, employeeType: "shift" }, [rest]).gross, 0);
  assert.equal(calculate(employee, [{ ...rest, enabled: false }]).gross, 0);
  assert.equal(calculate(employee, [holiday("2026-10-03")]).gross, 0);
  assert.equal(calculate({ ...employee, employeeType: "shift" }, [holiday("2026-10-03")]).gross, 100_000);
});
test("employment boundaries and dated employee types control paidHolidayDates", () => {
  const e = { ...employee, employeeType: "five_two", joinedAt: "2026-10-05", inactiveAt: "2026-10-06" };
  const rests = ["01", "05", "06", "07"].map(day => holiday(`2026-10-${day}`));
  assert.deepEqual(paidHolidayDates(e, [history(e)], rests, "2026-10-01", "2026-10-31"), ["2026-10-05", "2026-10-06"]);
  assert.throws(() => calculate(employee, [holiday("2026-10-01")], [], []), /цалингийн түүх/);
});
test("salary guarantee is not increased by holidays", () => {
  const e = { ...employee, fullSalaryRegardlessAttendance: true };
  assert.equal(calculate(e, [holiday("2026-10-01"), holiday("2026-10-03")]).gross, 2_200_000);
  assert.equal(calculate(e, [holiday("2026-10-01")], [record("2026-10-01")]).gross, 2_200_000);
  const shift = { ...e, employeeType: "shift" };
  assert.equal(calculate(shift, [holiday("2026-10-01"), holiday("2026-10-03")]).gross, 2_200_000);
});
test("shift daily rates and insurance count a paid holiday once", () => {
  const e = { ...employee, employeeType: "shift", salaryType: "daily", baseSalary: 100_000,
    socialInsuranceSalary: 2_200_000 };
  const line = calculate(e, [holiday("2026-10-01")], [record("2026-10-01")]);
  assert.equal(line.gross, 100_000); assert.equal(line.daysWorked, 1);
  assert.equal(line.socialInsuranceSalary, 100_000);
  const noWork = calculate(e, [holiday("2026-10-01")]);
  assert.equal(noWork.gross, 100_000); assert.equal(noWork.daysWorked, 0);
  assert.equal(noWork.socialInsuranceSalary, 100_000);
});
test("holiday-only advance is eligible and actual worked-day count stays zero", () => {
  const rests = [holiday("2026-10-01")];
  const office = calculatePayrollAdvanceLine(employee, [], [history()], "2026-10-01", "2026-10-31", "2026-10-15", rests);
  assert.equal(office.advanceAmount, 1_100_000); assert.equal(office.daysWorked, 0);
  const e = { ...employee, employeeType: "shift", salaryType: "daily", baseSalary: 100_000 };
  const shift = calculatePayrollAdvanceLine(e, [record("2026-10-01")], [history(e)], "2026-10-01", "2026-10-31", "2026-10-15", rests);
  assert.equal(shift.advanceAmount, 100_000); assert.equal(shift.daysWorked, 1);
});
test("cross-calendar-month payroll subtracts only weekday holidays within its effective period", () => {
  // 2026-10-26..2026-11-25 has 23 weekdays; 2026-10-26 is inside, 2026-11-26 is outside -> 22 expected workdays.
  const e = { ...employee, baseSalary: 2_200_000, socialInsuranceSalary: 2_200_000 };
  const result = calculatePayrollMonth("2026-11", { allEmployees: [e], salaryHistory: [history(e)],
    records: [record("2026-10-27")], allAdjustments: [], allAdvanceApprovals: [],
    holidays: [holiday("2026-10-26"), holiday("2026-11-26")] },
  { ...schedule, periodStartDay: 26, periodEndDay: 25 });
  assert.equal(result.periodStart, "2026-10-26");
  assert.equal(result.lines[0].gross, 100_000);
});
