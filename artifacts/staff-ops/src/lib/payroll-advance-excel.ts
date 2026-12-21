import ExcelJS from 'exceljs';
import type { PayrollAdvanceLine } from '@workspace/api-client-react';

export const payrollAdvanceWorkbookHeaders = [
  '№',
  'Ажилтан',
  'Төрөл',
  'Дансны дугаар',
  'Үндсэн цалин',
  'Ажилласан хоног',
  'Өдрийн цалин',
  'Нийт цалин',
  'Урьдчилгаа',
  'Авлага суутгал',
  'Гарт олгох',
  'Олгосон',
  'Үлдэгдэл',
  'Олгосон огноо',
  'Төлөв',
] as const;

export interface BuildPayrollAdvanceWorkbookOptions {
  month: string;
  periodStart?: string;
  advancePeriodEnd?: string;
  approved?: boolean;
  approvalDate?: string | null;
  lines: PayrollAdvanceLine[];
  overrideAmounts?: Record<number, string>;
}

const employeeTypeLabel = (type: PayrollAdvanceLine['employeeType']) =>
  type === 'office' ? 'Оффис' : type === 'five_two' ? '5/2' : 'Ээлжийн';

const round2 = (value: number) => Math.round(value * 100) / 100;

const linePaidAmount = (line: PayrollAdvanceLine) =>
  line.paidAmount ?? (line.paid ? Math.max(0, line.advanceAmount - (line.receivableDeduction ?? 0)) : 0);

/** Build a single-sheet Excel workbook containing only the advance payroll table. */
export function buildPayrollAdvanceWorkbook({
  month,
  periodStart,
  advancePeriodEnd,
  approved,
  approvalDate,
  lines,
  overrideAmounts = {},
}: BuildPayrollAdvanceWorkbookOptions) {
  if (!lines.length) {
    throw new Error('Татах урьдчилгаа цалингийн мөр байхгүй байна.');
  }
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Staff Ops';
  const sheet = workbook.addWorksheet('Урьдчилгаа цалин', {
    views: [{ state: 'frozen', xSplit: 2, ySplit: 3 }],
    pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });

  sheet.mergeCells(1, 1, 1, payrollAdvanceWorkbookHeaders.length);
  sheet.getCell('A1').value = `${month} сарын урьдчилгаа цалингийн хүснэгт`;
  sheet.getCell('A1').font = { bold: true, size: 15 };

  sheet.mergeCells(2, 1, 2, payrollAdvanceWorkbookHeaders.length);
  const periodLabel = periodStart && advancePeriodEnd ? `Бодох хугацаа: ${periodStart} – ${advancePeriodEnd}. ` : '';
  const statusLabel = approved ? `Төлөв: Батлагдсан${approvalDate ? ` (${approvalDate})` : ''}` : 'Төлөв: Батлаагүй';
  sheet.getCell('A2').value = `${periodLabel}${statusLabel}`;

  const header = sheet.getRow(3);
  header.values = [...payrollAdvanceWorkbookHeaders];
  header.height = 36;
  header.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2D6156' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  });

  lines.forEach((line, index) => {
    const rawOverride = overrideAmounts[line.employeeId];
    const parsedOverride = rawOverride !== undefined ? Number(rawOverride) : Number.NaN;
    const approvedAmount = Number.isFinite(parsedOverride) ? parsedOverride : line.advanceAmount;
    const deduction = line.receivableDeduction ?? 0;
    const payable = round2(Math.max(0, approvedAmount - deduction));
    const paid = round2(linePaidAmount(line));
    const remaining = round2(payable - paid);
    const paymentStatus = line.paid || (payable > 0 && remaining <= 0)
      ? 'Олгосон'
      : paid > 0
        ? 'Хэсэгчлэн'
        : 'Олгоогүй';

    const row = sheet.addRow([
      index + 1,
      line.employeeName,
      employeeTypeLabel(line.employeeType),
      line.bankAccountNumber ?? '',
      line.baseSalary,
      line.daysWorked,
      line.dailySalary,
      line.totalSalary,
      approvedAmount,
      deduction,
      payable,
      paid,
      remaining,
      line.paymentDate ?? '',
      paymentStatus,
    ]);
    for (const column of [2, 3, 4, 14, 15]) row.getCell(column).numFmt = '@';
    for (const column of [5, 7, 8, 9, 10, 11, 12, 13]) row.getCell(column).numFmt = '#,##0.00';
    row.getCell(6).numFmt = '#,##0.##';
    if (index % 2 === 1) {
      row.eachCell((cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F6F4' } };
      });
    }
  });

  const lastDataRow = sheet.rowCount;
  const totals = sheet.addRow(['Нийт']);
  totals.font = { bold: true };
  for (const column of [5, 6, 8, 9, 10, 11, 12, 13]) {
    const letter = sheet.getColumn(column).letter;
    const sum = lines.reduce((acc, _, idx) => acc + Number(sheet.getRow(idx + 4).getCell(column).value ?? 0), 0);
    totals.getCell(column).value = { formula: `SUM(${letter}4:${letter}${lastDataRow})`, result: round2(sum) };
    totals.getCell(column).numFmt = column === 6 ? '#,##0.##' : '#,##0.00';
  }

  sheet.autoFilter = { from: { row: 3, column: 1 }, to: { row: lastDataRow, column: payrollAdvanceWorkbookHeaders.length } };
  const widths = [6, 26, 12, 22, 18, 14, 16, 18, 18, 18, 18, 18, 18, 16, 14];
  sheet.columns.forEach((column, idx) => { column.width = widths[idx] ?? 16; });
  sheet.pageSetup.printTitlesRow = '1:3';
  return workbook;
}

export async function downloadPayrollAdvanceExcel(options: BuildPayrollAdvanceWorkbookOptions) {
  const workbook = buildPayrollAdvanceWorkbook(options);
  const buffer = await workbook.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([new Uint8Array(buffer)], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `Urdchilgaa-tsalin-${options.month}.xlsx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
