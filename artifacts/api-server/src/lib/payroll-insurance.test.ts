import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { pool, type employeesTable, type attendanceTable, type employeeSalaryHistoryTable } from "@workspace/db";
import { getPayrollSchedule, getPayrollSummary, monthlyIncomeTaxRelief, payrollPeriod } from "./payroll-calc-helpers.js";
import { weekdayDatesBetween, type PayrollCalculationData } from "./route-shared.js";
import { needsShiftWorkDays, PayrollConfigurationError } from "./shift-insurance.js";

type Employee = typeof employeesTable.$inferSelect;
type Attendance = typeof attendanceTable.$inferSelect;
type History = typeof employeeSalaryHistoryTable.$inferSelect;
const month = "2099-02";
let start: string;
let end: string;
function day(offset: number) {
  const date = new Date(`${start}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}
function employee(changes: Partial<Employee> = {}): Employee {
  const baseSalary = Number(changes.baseSalary ?? 100_000);
  const socialInsuranceSalary = Number(changes.socialInsuranceSalary ?? 1_200_000);
  const socialInsuranceMode = changes.socialInsuranceMode
    ?? (socialInsuranceSalary === 792_000 || socialInsuranceSalary < baseSalary ? "fixed" : "prorated");
  return { id: 999, name: "Insurance fixture", role: "Test", phone: "", bankAccountNumber: "",
    employeeType: "shift", salaryType: "daily", baseSalary: 100_000,
    socialInsuranceSalary: 1_200_000, socialInsuranceMode, payrollTaxExempt: false,
    fullSalaryRegardlessAttendance: false, payFrequency: "twice",
    monthlyExpectedWorkDays: 15, status: "active", joinedAt: start,
    inactiveAt: null, socialInsuranceProfile: null, ...changes };
}
function attendance(offset: number, status = "present"): Attendance {
  return { id: offset + 1, employeeId: 999, date: day(offset), clockIn: "08:00", clockOut: "16:00", hours: 8, status, createdAt: new Date(0) };
}
async function calculate(e: Employee, records: Attendance[], salaryHistory: History[] = [], extra: Partial<PayrollCalculationData> = {}) {
  const registeredHistory: History[] = salaryHistory.length ? salaryHistory : [{
    id: 1, employeeId: e.id, effectiveFrom: e.joinedAt, employeeType: e.employeeType,
    salaryType: e.salaryType, monthlyExpectedWorkDays: e.monthlyExpectedWorkDays,
    baseSalary: Number(e.baseSalary), socialInsuranceSalary: Number(e.socialInsuranceSalary),
    socialInsuranceMode: e.socialInsuranceMode,
    payrollTaxExempt: e.payrollTaxExempt, fullSalaryRegardlessAttendance: e.fullSalaryRegardlessAttendance,
    payFrequency: e.payFrequency, createdAt: new Date(0),
  }];
  const summary = await getPayrollSummary(month, {
    allEmployees: [e], salaryHistory: registeredHistory, records, allAdjustments: [], allAdvanceApprovals: [], ...extra,
  });
  assert.equal(summary.lines.length, 1);
  return summary.lines[0];
}

before(async () => {
  const period = payrollPeriod(month, await getPayrollSchedule(month));
  start = period.periodStart;
  end = period.periodEnd;
});
after(() => pool.end());

describe("actual shift attendance insurance proration", () => {
  it("uses the full configured lower insurance salary, not attendance-prorated gross", async () => {
    for (const employeeType of ["office", "shift"] as const) {
      for (const salaryType of ["monthly", "daily"] as const) {
        const e = employee({ employeeType, salaryType, baseSalary: 2_000_000, socialInsuranceSalary: 1_000_000 });
        const record = { ...attendance(0), date: weekdayDatesBetween(start, end)[0] };
        const line = await calculate(e, [record]);
        assert.equal(line.socialInsuranceSalary, 1_000_000);
        assert.equal(line.socialInsurance, 115_000);
        assert.equal(line.taxableIncome, 885_000);
        assert.equal(line.incomeTax, 70_500);
        if (salaryType === "monthly") assert.ok(line.gross < 1_000_000);
        assert.equal((await calculate(e, [])).socialInsuranceSalary, 0);
        assert.equal((await calculate(e, [{ ...record, status: "absent" }, { ...attendance(1), status: "leave" }])).socialInsuranceSalary, 0);
        assert.equal((await calculate({ ...e, payrollTaxExempt: true }, [record])).socialInsuranceSalary, 0);
      }
    }
  });
  it("uses dated configured salaries, not current settings, to choose fixed deductions", async () => {
    const e = employee({ salaryType: "monthly", baseSalary: 500_000, socialInsuranceSalary: 1_000_000 });
    const history: History[] = [{
      id: 1, employeeId: e.id, effectiveFrom: start, employeeType: e.employeeType,
      salaryType: e.salaryType, monthlyExpectedWorkDays: e.monthlyExpectedWorkDays,
      baseSalary: 2_000_000, socialInsuranceSalary: 1_000_000, socialInsuranceMode: "fixed",
      payrollTaxExempt: false, fullSalaryRegardlessAttendance: false, payFrequency: "twice", createdAt: new Date(0),
    }];
    assert.equal((await calculate(e, [attendance(0)], history)).socialInsuranceSalary, 1_000_000);
    history[0].baseSalary = 500_000;
    history[0].socialInsuranceMode = "prorated";
    assert.equal((await calculate({ ...e, baseSalary: 2_000_000 }, [attendance(0)], history)).socialInsuranceSalary, 66_666.67);
  });
  it("keeps equal or higher configured insurance salaries prorated", async () => {
    for (const socialInsuranceSalary of [2_000_000, 2_400_000]) {
      const line = await calculate(employee({ salaryType: "monthly", baseSalary: 2_000_000, socialInsuranceSalary }),
        [attendance(0)]);
      assert.equal(line.socialInsuranceSalary, Math.round(socialInsuranceSalary / 15 * 100) / 100);
    }
  });
  it("uses an unchanged insurance base once when a mid-month raise makes it lower than base salary", async () => {
    const e = employee({ salaryType: "monthly", baseSalary: 1_700_000,
      socialInsuranceSalary: 1_500_000, monthlyExpectedWorkDays: 14 });
    const history: History[] = [
      { id: 1, employeeId: e.id, effectiveFrom: start, employeeType: "shift", salaryType: "monthly",
        monthlyExpectedWorkDays: 14, baseSalary: 1_500_000, socialInsuranceSalary: 1_500_000, socialInsuranceMode: "prorated",
        payrollTaxExempt: false, fullSalaryRegardlessAttendance: false, payFrequency: "twice", createdAt: new Date(0) },
      { id: 2, employeeId: e.id, effectiveFrom: day(1), employeeType: "shift", salaryType: "monthly",
        monthlyExpectedWorkDays: 14, baseSalary: 1_700_000, socialInsuranceSalary: 1_500_000, socialInsuranceMode: "fixed",
        payrollTaxExempt: false, fullSalaryRegardlessAttendance: false, payFrequency: "twice", createdAt: new Date(0) },
    ];
    for (const count of [2, 14, 20]) {
      const records = Array.from({ length: count }, (_, i) => attendance(i));
      const line = await calculate(e, records, history);
      assert.equal(line.socialInsuranceSalary, 1_500_000);
      assert.equal(line.socialInsurance, 172_500);
      assert.equal(line.incomeTax, 116_750);
      assert.equal(line.gross, Math.round((1_500_000 / 14 + 1_700_000 / 14 * (count - 1)) * 100) / 100);
    }
    assert.equal((await calculate(e, [], history)).socialInsuranceSalary, 0);
    // A later raise does not retroactively qualify attendance before it.
    assert.equal((await calculate(e, [attendance(0)], history)).socialInsuranceSalary, 107_142.86);
  });
  it("preserves all paid amounts and prior debt when using a configured lower base", async () => {
    const e = employee({ salaryType: "monthly", baseSalary: 2_000_000, socialInsuranceSalary: 1_000_000 });
    const line = await calculate(e, [attendance(0)], [], {
      allAdjustments: [{
        id: 1, employeeId: 999, month, manualDeduction: 5_000, paidAmount: 50_000, paymentDate: day(0),
        secondPaidAmount: 10_000, secondPaymentDate: day(1), receivableId: null, journalEntryId: null,
        advanceAmount: 0, taxRelief: 0, additionalPayments: [], updatedAt: new Date(0),
      }],
      openingBalances: [{ employeeId: 999, balanceAmount: 25_000 }],
    });
    assert.equal(line.socialInsuranceSalary, 1_000_000);
    assert.equal(line.paidAmount, 60_000);
    assert.equal(line.secondPaidAmount, 10_000);
    assert.equal(line.balanceAmount, Math.round((line.gross - 115_000 - 70_500 - 5_000 - 60_000 + 25_000) * 100) / 100);
  });
  it("uses the full 792,000 minimum for both deductions without changing earned salary", async () => {
    for (const employeeType of ["office", "shift"] as const) {
      for (const salaryType of ["monthly", "daily"] as const) {
        const e = employee({ employeeType, salaryType, socialInsuranceSalary: 792_000 });
        const record = { ...attendance(0), date: weekdayDatesBetween(start, end)[0] };
        const line = await calculate(e, [record]);
        const ordinary = await calculate({ ...e, socialInsuranceSalary: 1_200_000 }, [record]);
        assert.equal(line.socialInsuranceSalary, 792_000);
        assert.equal(line.socialInsurance, 91_080);
        assert.equal(line.taxableIncome, 700_920);
        assert.equal(line.taxRelief, 18_000);
        assert.equal(line.incomeTax, 52_092);
        assert.equal(line.gross, ordinary.gross);
      }
    }
  });
  it("does not increase the fixed minimum for attendance above expected days", async () => {
    const line = await calculate(employee({ socialInsuranceSalary: 792_000, monthlyExpectedWorkDays: 1 }),
      [attendance(0), attendance(1, "late"), attendance(2)]);
    assert.equal(line.socialInsuranceSalary, 792_000);
  });
  it("distinguishes guaranteed salary from ordinary unworked months and tax exemptions", async () => {
    for (const employeeType of ["office", "shift"] as const) {
      for (const fullSalaryRegardlessAttendance of [false, true]) {
        const e = employee({ employeeType, fullSalaryRegardlessAttendance, socialInsuranceSalary: 792_000 });
        for (const records of [[], [attendance(0, "absent"), attendance(1, "leave")]]) {
          const line = await calculate(e, records);
          assert.equal(line.socialInsuranceSalary, fullSalaryRegardlessAttendance ? 792_000 : 0);
          assert.equal(line.socialInsurance, fullSalaryRegardlessAttendance ? 91_080 : 0);
          assert.equal(line.incomeTax, fullSalaryRegardlessAttendance ? 52_092 : 0);
        }
        const exempt = await calculate({ ...e, payrollTaxExempt: true }, [attendance(0)]);
        assert.equal(exempt.socialInsuranceSalary, 0);
        assert.equal(exempt.incomeTax, 0);
      }
    }
  });
  it("does not prorate the minimum for mid-month employment or weekend work", async () => {
    const e = employee({ joinedAt: day(2), inactiveAt: day(4), socialInsuranceSalary: 792_000 });
    const line = await calculate(e, [attendance(1), attendance(2, "late"), attendance(5)]);
    assert.equal(line.daysWorked, 1);
    assert.equal(line.socialInsuranceSalary, 792_000);
    const unworked = await calculate(e, [attendance(1), attendance(5)]);
    assert.equal(unworked.socialInsuranceSalary, 0);
    const weekend = Array.from({ length: 7 }, (_, i) => day(i))
      .find(date => !weekdayDatesBetween(start, end).includes(date))!;
    const office = await calculate(employee({ employeeType: "office", socialInsuranceSalary: 792_000 }),
      [{ ...attendance(0), date: weekend }]);
    assert.equal(office.socialInsuranceSalary, 792_000);
  });
  it("uses the saved effective salary rather than today's minimum setting", async () => {
    const e = employee();
    const history: History[] = [{
      id: 1, employeeId: e.id, effectiveFrom: start, employeeType: e.employeeType,
      salaryType: e.salaryType, monthlyExpectedWorkDays: e.monthlyExpectedWorkDays,
      baseSalary: Number(e.baseSalary), socialInsuranceSalary: 792_000, socialInsuranceMode: "fixed",
      payrollTaxExempt: false, fullSalaryRegardlessAttendance: false, payFrequency: "twice", createdAt: new Date(0),
    }];
    assert.equal((await calculate(e, [attendance(0)], history)).socialInsuranceSalary, 792_000);
    history[0].socialInsuranceSalary = 1_200_000;
    history[0].socialInsuranceMode = "prorated";
    assert.equal((await calculate({ ...e, socialInsuranceSalary: 792_000 }, [attendance(0)], history))
      .socialInsuranceSalary, 80_000);
  });
  it("preserves paid installments and prior balances when recalculating minimum deductions", async () => {
    const line = await calculate(employee({ socialInsuranceSalary: 792_000 }), [attendance(0)], [], {
      allAdjustments: [{
        id: 1, employeeId: 999, month, manualDeduction: 0, paidAmount: 50_000, paymentDate: day(0),
        secondPaidAmount: 10_000, secondPaymentDate: day(1), receivableId: null, journalEntryId: null,
        advanceAmount: 0, taxRelief: 0, additionalPayments: [], updatedAt: new Date(0),
      }],
      openingBalances: [{ employeeId: 999, balanceAmount: 25_000 }],
    });
    assert.equal(line.socialInsuranceSalary, 792_000);
    assert.equal(line.paidAmount, 60_000);
    assert.equal(line.secondPaidAmount, 10_000);
    assert.equal(line.balanceAmount, line.gross - 91_080 - 52_092 - 60_000 + 25_000);
  });
  it("uses 10 actual days / 15 expected days for daily-paid workers", async () => {
    const line = await calculate(employee(), Array.from({ length: 10 }, (_, i) => attendance(i)));
    assert.equal(line.daysWorked, 10);
    assert.equal(line.gross, 1_000_000);
    assert.equal(line.socialInsuranceSalary, 800_000);
    assert.equal(line.socialInsurance, 92_000);
    assert.equal(line.taxableIncome, 708_000);
    assert.equal(line.taxRelief, 18_000);
    assert.equal(line.incomeTax, 52_800);
  });
  it("uses the same insurance base for monthly-paid shift workers", async () => {
    const line = await calculate(employee({ salaryType: "monthly", baseSalary: 1_500_000 }), [attendance(0), attendance(1)]);
    assert.equal(line.gross, 200_000);
    assert.equal(line.socialInsuranceSalary, 1_200_000);
  });
  it("counts weekends and late attendance, excludes leave, absence, and out-of-employment days", async () => {
    const line = await calculate(employee({ joinedAt: day(1), inactiveAt: day(5), status: "inactive" }),
      [attendance(0), attendance(1), attendance(2, "late"), attendance(3, "leave"), attendance(4, "absent"), attendance(5), attendance(6)]);
    assert.equal(line.daysWorked, 3);
    assert.equal(line.hours, 24);
    assert.equal(line.socialInsuranceSalary, 240_000);
    assert.equal(line.gross, 300_000);
  });
  it("does not cap insurance at expected days", async () => {
    const line = await calculate(employee({ monthlyExpectedWorkDays: 2 }), [attendance(0), attendance(1), attendance(2)]);
    assert.equal(line.socialInsuranceSalary, 1_800_000);
  });
  it("uses each attendance date's insured salary and expected-days history", async () => {
    const e = employee();
    const history: History[] = [
      { id: 1, employeeId: e.id, effectiveFrom: start, employeeType: "shift", salaryType: "daily", monthlyExpectedWorkDays: 15,
        baseSalary: 100_000, socialInsuranceSalary: 1_200_000, socialInsuranceMode: "prorated", payrollTaxExempt: false, fullSalaryRegardlessAttendance: false, payFrequency: "twice", createdAt: new Date(0) },
      { id: 2, employeeId: e.id, effectiveFrom: day(2), employeeType: "shift", salaryType: "daily", monthlyExpectedWorkDays: 10,
        baseSalary: 120_000, socialInsuranceSalary: 1_500_000, socialInsuranceMode: "prorated", payrollTaxExempt: false, fullSalaryRegardlessAttendance: false, payFrequency: "twice", createdAt: new Date(0) },
    ];
    const line = await calculate(e, [attendance(0), attendance(1), attendance(2)], history);
    assert.equal(line.socialInsuranceSalary, 310_000);
    assert.equal(line.gross, 320_000);
  });
  it("leaves tax-exempt shifts and shifts without worked days untaxed", async () => {
    const exempt = await calculate(employee({ payrollTaxExempt: true, monthlyExpectedWorkDays: 0 }), [attendance(0)]);
    assert.equal(exempt.socialInsuranceSalary, 0);
    assert.equal(exempt.incomeTax, 0);
    assert.equal(exempt.taxRelief, 0);
    const absent = await calculate(employee(), [attendance(0, "absent"), attendance(1, "leave")]);
    assert.equal(absent.socialInsuranceSalary, 0);
    const noRecords = await calculate(employee(), []);
    assert.equal(noRecords.gross, 0);
    assert.equal(noRecords.socialInsuranceSalary, 0);
  });
  it("reports an invalid denominator instead of silently using office weekdays", async () => {
    await assert.rejects(calculate(employee({ monthlyExpectedWorkDays: 0 }), [attendance(0)]), PayrollConfigurationError);
    assert.equal(needsShiftWorkDays(employee()), true);
    assert.equal(needsShiftWorkDays(employee({ payrollTaxExempt: true })), false);
  });
  it("preserves gross salary override and its insurance without requiring attendance", async () => {
    const full = await calculate(employee({ fullSalaryRegardlessAttendance: true }), []);
    assert.equal(full.socialInsuranceSalary, 1_200_000);
    assert.equal(full.gross, 1_500_000);
    const weekday = weekdayDatesBetween(start, end)[0];
    const office = await calculate(employee({ employeeType: "office", salaryType: "monthly", baseSalary: 1_500_000, monthlyExpectedWorkDays: 0 }), [{ ...attendance(0), date: weekday }]);
    assert.equal(office.socialInsuranceSalary, 1_200_000);
    const noAttendance = await calculate(employee({ employeeType: "office", salaryType: "monthly" }), []);
    assert.equal(noAttendance.socialInsuranceSalary, 0);
    const leave = { ...attendance(0), date: weekday, status: "leave" };
    const prorated = await calculate(employee({ employeeType: "office", salaryType: "monthly" }), [leave]);
    assert.equal(prorated.gross, 0);
    assert.equal(prorated.socialInsuranceSalary, 0);
  });
  it("deducts both taxes on guaranteed executive salary without attendance", async () => {
    const e = employee({ employeeType: "office", salaryType: "monthly", baseSalary: 10_000_000,
      socialInsuranceSalary: 6_000_000, monthlyExpectedWorkDays: 0, fullSalaryRegardlessAttendance: true });
    const line = await calculate(e, []);
    assert.equal(line.daysWorked, 0);
    assert.equal(line.gross, 10_000_000);
    assert.equal(line.socialInsuranceSalary, 6_000_000);
    assert.equal(line.socialInsurance, 690_000);
    assert.equal(line.incomeTax, 531_000);
    assert.equal(line.net, 8_779_000);
  });
  it("covers tax entitlement across employee type, salary type, insurance base, exemption and attendance", async () => {
    for (const employeeType of ["office", "shift"] as const) {
      for (const salaryType of ["monthly", "daily"] as const) {
        for (const socialInsuranceSalary of [792_000, 1_000_000, 2_000_000, 2_400_000]) {
          for (const fullSalaryRegardlessAttendance of [false, true]) {
            for (const payrollTaxExempt of [false, true]) {
              for (const worked of [false, true]) {
                const e = employee({ employeeType, salaryType, baseSalary: 2_000_000,
                  socialInsuranceSalary, fullSalaryRegardlessAttendance, payrollTaxExempt });
                const records = worked ? [{ ...attendance(0), date: weekdayDatesBetween(start, end)[0] }] : [];
                const line = await calculate(e, records);
                const entitled = !payrollTaxExempt && (worked || fullSalaryRegardlessAttendance);
                const context = JSON.stringify({ employeeType, salaryType, socialInsuranceSalary,
                  fullSalaryRegardlessAttendance, payrollTaxExempt, worked });
                assert.equal(line.socialInsuranceSalary > 0, entitled, context);
                if (entitled && (socialInsuranceSalary === 792_000 || socialInsuranceSalary < 2_000_000)) {
                  assert.equal(line.socialInsuranceSalary, socialInsuranceSalary, context);
                }
                assert.equal(line.socialInsurance, Math.round(line.socialInsuranceSalary * 0.115 * 100) / 100, context);
                assert.equal(line.deductions, line.socialInsurance + line.incomeTax, context);
              }
            }
          }
        }
      }
    }
  });
  it("keeps recorded payments unchanged during recalculation", async () => {
    const line = await calculate(employee(), [attendance(0)], [], {
      allAdjustments: [{
        id: 1, employeeId: 999, month, manualDeduction: 0, paidAmount: 50_000, paymentDate: day(0),
        secondPaidAmount: 10_000, secondPaymentDate: day(1), receivableId: null, journalEntryId: null,
        advanceAmount: 0, taxRelief: 0, additionalPayments: [], updatedAt: new Date(0),
      }],
    });
    assert.equal(line.paidAmount, 60_000);
    assert.equal(line.secondPaidAmount, 10_000);
    assert.equal(line.balanceAmount, line.gross - line.deductions - 60_000);
  });
  it("retains the existing relief brackets", () => {
    assert.equal(monthlyIncomeTaxRelief(800_000), 18_000);
    assert.equal(monthlyIncomeTaxRelief(3_100_000), 0);
  });
  it("respects explicit socialInsuranceMode: fixed keeps entered amount even with overtime, prorated scales with worked days", async () => {
    const weekdays = weekdayDatesBetween(start, end);
    const weekend = Array.from({ length: 30 }, (_, i) => day(i)).find(d => !weekdays.includes(d))!;
    const overtimeRecords = [...weekdays, weekend].map((d, i) => ({ ...attendance(i), date: d }));
    const expectedOvertime = Math.round(2_200_000 * (weekdays.length + 1) / weekdays.length * 100) / 100;
    const expectedShort = Math.round(2_200_000 * 10 / weekdays.length * 100) / 100;
    const fixedOffice = employee({
      employeeType: "office", salaryType: "monthly", monthlyExpectedWorkDays: 0,
      baseSalary: 2_200_000, socialInsuranceSalary: 2_200_000, socialInsuranceMode: "fixed",
    });
    const fixedOvertime = await calculate(fixedOffice, overtimeRecords);
    assert.equal(fixedOvertime.gross, expectedOvertime);
    assert.equal(fixedOvertime.socialInsuranceSalary, 2_200_000);
    const fixedShort = await calculate(fixedOffice, overtimeRecords.slice(0, 10));
    assert.equal(fixedShort.gross, expectedShort);
    assert.equal(fixedShort.socialInsuranceSalary, 2_200_000);
    assert.equal((await calculate(fixedOffice, [])).socialInsuranceSalary, 0);

    const proratedOffice = employee({
      employeeType: "office", salaryType: "monthly", monthlyExpectedWorkDays: 0,
      baseSalary: 2_200_000, socialInsuranceSalary: 2_200_000, socialInsuranceMode: "prorated",
    });
    const proratedOvertime = await calculate(proratedOffice, overtimeRecords);
    assert.equal(proratedOvertime.gross, expectedOvertime);
    assert.equal(proratedOvertime.socialInsuranceSalary, expectedOvertime);
  });
});
