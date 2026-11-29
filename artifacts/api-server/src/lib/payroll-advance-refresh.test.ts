import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeRecalculatedAdvances } from "./payroll-advance-refresh.js";
import { advanceFinancials, advancePaidAmount, advanceSettledAmount } from "./payroll-advance-installments.js";

const line = (employeeId = 1, advanceAmount = 1000) => ({
  employeeId, employeeName: `Fixture ${employeeId}`, employeeType: "shift" as const,
  baseSalary: 100, daysWorked: 10, dailySalary: 100, totalSalary: advanceAmount,
  advanceAmount, paid: false,
});

test("approved unpaid amounts follow new attendance; new employees join without payment", () => {
  const result = mergeRecalculatedAdvances([line()], [line(1, 1500), line(2, 300)]);
  assert.equal(result[0].advanceAmount, 1500);
  assert.equal(advancePaidAmount(result[0]), 0);
  assert.equal(result[0].remainingBalance, 1500);
  assert.equal(result[1].employeeId, 2);
  assert.equal(advancePaidAmount(result[1]), 0);
});

test("partial installments and receivable links survive increased and reduced earnings", () => {
  const old = { ...line(), payments: [
    { sequence: 1, amount: 100, date: "2026-11-10" },
    { sequence: 4, amount: 200, date: "2026-11-12" },
  ], nextPaymentSequence: 8, receivableDeduction: 100, receivableId: 5,
  receivableJournalEntryId: 7, receivableDate: "2026-11-11" };
  const before = structuredClone(old);
  for (const amount of [1500, 1000, 300, 0]) {
    const [next] = mergeRecalculatedAdvances([old], [line(1, amount)]);
    assert.equal(next.advanceAmount, amount);
    assert.equal(advancePaidAmount(next), 300);
    assert.equal(advanceSettledAmount(next), 400);
    assert.equal(next.remainingBalance, amount - 400);
    assert.equal(next.paid, amount <= 400);
    assert.deepEqual(next.payments, old.payments);
    assert.equal(next.nextPaymentSequence, 8);
    assert.equal(next.receivableJournalEntryId, 7);
    assert.equal(next.receivableId, 5);
    assert.equal(next.receivableDate, old.receivableDate);
  }
  assert.deepEqual(old, before);
});

test("dated legacy payments are materialized at their original amount, date and source slot", () => {
  const old = { ...line(), paid: true, paymentDate: "2026-11-10", receivableDeduction: 200 };
  for (const amount of [1500, 100]) {
    const [next] = mergeRecalculatedAdvances([old], [line(1, amount)]);
    assert.deepEqual(next.payments, [{ sequence: 1, amount: 800, date: "2026-11-10" }]);
    assert.equal(next.paidAmount, 800);
    assert.equal(advanceSettledAmount(next), 1000);
    assert.equal(next.remainingBalance, amount - 1000);
  }
});

test("undated historical paid amounts survive repeated refreshes without invented dates", () => {
  const [first] = mergeRecalculatedAdvances([{ ...line(), paid: true }], [line(1, 1500)]);
  assert.equal(first.paid, false);
  assert.equal(first.paidAmount, 1000);
  assert.equal(first.paymentDate, undefined);
  assert.equal(first.payments, undefined);
  const [second] = mergeRecalculatedAdvances([first], [line(1, 500)]);
  assert.equal(advancePaidAmount(second), 1000);
  assert.equal(second.remainingBalance, -500);
});

test("missing attendance removes unpaid rows but retains money already paid or settled", () => {
  const old = [{ ...line(1), payments: [{ sequence: 1, amount: 200, date: "2026-11-10" }] },
    line(2), { ...line(3), receivableDeduction: 100, receivableJournalEntryId: 9 }];
  const result = mergeRecalculatedAdvances(old, []);
  assert.deepEqual(result.map(row => row.employeeId), [1, 3]);
  assert.equal(result[0].advanceAmount, 0);
  assert.equal(result[0].daysWorked, 0);
  assert.equal(result[0].remainingBalance, -200);
  assert.equal(result[1].remainingBalance, -100);
});

test("single-employee refresh leaves every other employee unchanged", () => {
  const old = [line(1), { ...line(2), paid: true }];
  const result = mergeRecalculatedAdvances(old, [line(1, 2000)], 1);
  assert.equal(result[0].advanceAmount, 2000);
  assert.deepEqual(result[1], old[1]);
  assert.equal(result.length, 2);
});

test("receivable settlement above recalculated earnings is a visible overpayment, not new cash", () => {
  assert.equal(advanceFinancials({ advanceAmount: 100, receivableDeduction: 150, payments: [] }).remainingBalance, -50);
});
