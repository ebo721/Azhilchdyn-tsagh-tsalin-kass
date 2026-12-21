import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { buildPayrollAdvanceWorkbook, payrollAdvanceWorkbookHeaders } from './payroll-advance-excel';

test('advance payroll workbook contains only the advance salary sheet with accurate totals and overrides', async () => {
  const workbook = buildPayrollAdvanceWorkbook({
    month: '2026-09',
    periodStart: '2026-08-26',
    advancePeriodEnd: '2026-09-10',
    approved: true,
    approvalDate: '2026-09-10',
    lines: [
      {
        employeeId: 1,
        employeeName: 'Б. Бат',
        bankAccountNumber: '5012345678',
        employeeType: 'office',
        baseSalary: 2000000,
        daysWorked: 10,
        dailySalary: 95238,
        totalSalary: 2000000,
        advanceAmount: 1000000,
        receivableDeduction: 100000,
        paid: true,
        paidAmount: 900000,
        paymentDate: '2026-09-10',
      },
      {
        employeeId: 2,
        employeeName: 'Д. Сараа',
        bankAccountNumber: '5098765432',
        employeeType: 'shift',
        baseSalary: 0,
        daysWorked: 6,
        dailySalary: 80000,
        totalSalary: 480000,
        advanceAmount: 480000,
        receivableDeduction: 0,
        paid: false,
        paidAmount: 200000,
        paymentDate: null,
      },
    ],
    overrideAmounts: { 2: '450000' },
  });

  const roundTrip = new ExcelJS.Workbook();
  await roundTrip.xlsx.load(await workbook.xlsx.writeBuffer());

  assert.equal(roundTrip.worksheets.length, 1);
  const sheet = roundTrip.worksheets[0];
  assert.equal(sheet.name, 'Урьдчилгаа цалин');
  assert.equal(sheet.getCell('A1').value, '2026-09 сарын урьдчилгаа цалингийн хүснэгт');
  assert.deepEqual(
    payrollAdvanceWorkbookHeaders.map((_, idx) => sheet.getRow(3).getCell(idx + 1).value),
    [...payrollAdvanceWorkbookHeaders],
  );

  // Row 4: office employee
  assert.equal(sheet.getRow(4).getCell(2).value, 'Б. Бат');
  assert.equal(sheet.getRow(4).getCell(3).value, 'Оффис');
  assert.equal(sheet.getRow(4).getCell(4).value, '5012345678');
  assert.equal(sheet.getRow(4).getCell(9).value, 1000000);
  assert.equal(sheet.getRow(4).getCell(10).value, 100000);
  assert.equal(sheet.getRow(4).getCell(11).value, 900000);
  assert.equal(sheet.getRow(4).getCell(12).value, 900000);
  assert.equal(sheet.getRow(4).getCell(13).value, 0);
  assert.equal(sheet.getRow(4).getCell(15).value, 'Олгосон');

  // Row 5: shift employee with override amount 450,000 and partial payment 200,000
  assert.equal(sheet.getRow(5).getCell(2).value, 'Д. Сараа');
  assert.equal(sheet.getRow(5).getCell(9).value, 450000);
  assert.equal(sheet.getRow(5).getCell(11).value, 450000);
  assert.equal(sheet.getRow(5).getCell(12).value, 200000);
  assert.equal(sheet.getRow(5).getCell(13).value, 250000);
  assert.equal(sheet.getRow(5).getCell(15).value, 'Хэсэгчлэн');

  // Row 6: totals
  assert.equal(sheet.getRow(6).getCell(1).value, 'Нийт');
  assert.equal((sheet.getRow(6).getCell(9).value as { result: number }).result, 1450000);
  assert.equal((sheet.getRow(6).getCell(11).value as { result: number }).result, 1350000);
  assert.equal((sheet.getRow(6).getCell(12).value as { result: number }).result, 1100000);
  assert.equal((sheet.getRow(6).getCell(13).value as { result: number }).result, 250000);
});
