const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

// Render the real page with read-only fixtures: no authentication or database writes.
let lines = [];
let advanceLines = [];
let advanceFilter = 'all';
let advanceShiftFilter = 'all';
let shiftPlans = [];
let renderAdvanceSection = false;
let filterIndex = 0;
const baseLine = {
  employeeId: 1, employeeName: 'Fixture', role: 'Test', daysWorked: 20,
  gross: 1000, deductions: 100, paidAmount: 900, carryoverAmount: 0,
  socialInsuranceSalary: 0, socialInsurance: 0, incomeTax: 0, taxRelief: 0, advanceAmount: 0,
  manualDeduction: 0, paymentDate: null, secondPaymentDate: null,
};
const money = (value = 0) => `${new Intl.NumberFormat('mn-MN', { maximumFractionDigits: 0 }).format(value)} ₮`;
const query = (data) => ({ data, isLoading: false, isError: false });
const mutation = () => ({ isPending: false, mutate() {} });
const api = {
  useGetPayroll: () => query({ month: '2026-09', periodStart: '2026-09-01', periodEnd: '2026-09-30', lines }),
  useGetPayrollAdvance: () => query({ lines: advanceLines, approved: false, periodStart: '2026-09-01', advancePeriodEnd: '2026-09-15' }),
  useListShifts: () => query([{ id: 1, name: 'Нэгдүгээр ээлж' }, { id: 2, name: 'Хоёрдугаар ээлж' }]),
  useListShiftPlans: ({ month }) => query(shiftPlans.filter(plan => plan.date.startsWith(month))),
  useListCashClosures: () => query([]),
  useGetAuthSession: () => query({ role: 'admin' }),
};
const stub = (props) => React.createElement('div', { 'data-testid': props['data-testid'] }, props.children);
const source = fs.readFileSync(path.join(__dirname, 'Payroll.tsx'), 'utf8');
const compiled = ts.transpileModule(source, {
  reportDiagnostics: true,
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
});
assert.equal(compiled.diagnostics.length, 0);
const pageModule = { exports: {} };
vm.runInNewContext(compiled.outputText + '\nexports.AdjustmentFixture = PayrollAdjustmentModal; exports.filterPayrollAdvanceLines = filterPayrollAdvanceLines;', {
  module: pageModule, exports: pageModule.exports, console,
  URLSearchParams, window: { location: { search: '' } },
  require(id) {
    if (id === 'wouter') return { useSearch: () => renderAdvanceSection ? 'section=advance' : '', useLocation: () => ['/payroll', () => {}] };
    if (id === '@/lib/payroll-sections') return {
      parsePayrollSection: (search) => new URLSearchParams(search).get('section') === 'advance' ? 'advance' : 'final',
      payrollMonth: (_search, fallback) => fallback,
    };
    if (id === '@/components/PayrollRegister') {
      // The page owns amounts and actions; browser specs exercise the real
      // register's collapsed/expanded interaction and seven-column layout.
      const component = { exports: {} };
      const js = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../components/PayrollRegister.tsx'), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
      }).outputText;
      vm.runInNewContext(js, { exports: component.exports, require(name) {
        if (name === '@/lib/utils') return { cn: (...values) => values.filter(Boolean).join(' ') };
        if (name === 'lucide-react') return { ChevronRight: () => null };
        return require(name);
      } });
      return { ...component.exports, PayrollRegister: ({ lines, renderRow }) => React.createElement('table', null,
        React.createElement('tbody', null, lines.map(line => {
          const row = renderRow(line, true, () => {});
          return React.createElement(React.Fragment, { key: line.employeeId },
            React.createElement('tr', null, row.cells),
            React.createElement('tr', null, React.createElement('td', { colSpan: 7 }, row.details)));
        }))) };
    }
    if (id === 'react') return {
      ...React, useEffect() {}, useRef: (value) => ({ current: value }),
      useState: (value) => {
        if (value === 'all') {
          filterIndex += 1;
          if (filterIndex === 1) return [advanceFilter, () => {}];
          if (filterIndex === 2) return [advanceShiftFilter, () => {}];
        }
        return [typeof value === 'function' ? value() : value, () => {}];
      },
    };
    if (id === 'react/jsx-runtime') return require('react/jsx-runtime');
    if (id === '@workspace/api-client-react') return new Proxy(api, {
      get: (object, key) => key in object ? object[key] : mutation,
    });
    if (id === '@tanstack/react-query') return { useQueryClient: () => ({ invalidateQueries() {} }) };
    if (id === 'react-hook-form') return { useForm: () => ({ handleSubmit: (handler) => handler, register: () => ({}), watch: () => 0 }) };
    if (id === '@/lib/payroll-receivable-balance') return { payrollReceivableBalance: () => ({ open: 0, available: 0 }) };
    if (id === '@/lib/utils') return { cn: (...args) => args.filter(Boolean).join(' ') };
    if (id === '@/lib/app-shared') return {
      money, currentMonth: () => '2026-09', today: () => '2026-09-30', dateLabel: (date) => date,
    };
    if (id === '@/hooks/useQueueDeletion') return { useQueueDeletion: mutation };
    return new Proxy({}, { get: () => stub });
  },
});
const render = (fixtures) => {
  filterIndex = 0;
  lines = fixtures.map((line, index) => ({ ...baseLine, employeeId: index + 1, ...line }));
  return renderToStaticMarkup(React.createElement(pageModule.exports.Payroll));
};
const remainingCell = (html, testId = 'value-payroll-remaining-1') =>
  html.match(new RegExp(`<(?:td|span)[^>]*data-testid="${testId}"[^>]*>([^<]*)</(?:td|span)>`))[1];

test('compact rows preserve signed balances and positive and negative carryforwards', () => {
  const html = render([
    { paidAmount: 800 }, { paidAmount: 950 },
    { carryoverAmount: 30 }, { carryoverAmount: -20 },
  ]);
  assert.equal(remainingCell(html, 'value-payroll-remaining-1'), money(100));
  assert.equal(remainingCell(html, 'value-payroll-remaining-2'), `(${money(50)})`);
  assert.equal(remainingCell(html, 'value-payroll-remaining-3'), money(30));
  assert.equal(remainingCell(html, 'value-payroll-remaining-4'), `(${money(20)})`);
});

test('zeroes each row within one tugrik before summing', () => {
  const html = render([{ paidAmount: 899 }, { paidAmount: 899 }, { paidAmount: 901 }]);
  assert.equal(remainingCell(html), money(0));
  for (const id of [1, 2, 3]) {
    assert.equal(remainingCell(html, `value-payroll-remaining-${id}`), money(0));
  }
});

test('payroll register Excel and insurance upload remain separate admin controls', () => {
  const html = render([]);
  assert.match(html, /data-testid="button-download-payroll-workbook"/);
  assert.match(html, /Цалингийн хүснэгт · Excel/);
  assert.match(html, /data-testid="button-download-insurance-report"/);
});

test('updated data replaces the total and negative totals retain row formatting', () => {
  assert.equal(remainingCell(render([{ paidAmount: 800 }])), money(100));
  assert.equal(remainingCell(render([{ paidAmount: 1000 }])), `(${money(100)})`);
  assert.equal(remainingCell(render([{ paidAmount: 900 }])), money(0));
});

test('removed dashboard totals do not reappear for empty or populated payroll', () => {
  assert.doesNotMatch(render([{}]), /<tfoot|value-payroll-total/);
  assert.doesNotMatch(render([]), /value-payroll-total-remaining/);
});

test('shows the saved insurance salary separately from gross and deductions, including zero and uncomputed rows', () => {
  const html = render([
    { gross: 2500000, socialInsuranceSalary: 1200000, socialInsurance: 138000 },
    { socialInsuranceSalary: 0 },
    { socialInsuranceSalary: 999999, calculationReady: false },
  ]);
  assert.match(html, /НДШ бодох цалин/);
  assert.equal(remainingCell(html, 'value-payroll-insurance-salary-1'), money(1200000));
  assert.equal(remainingCell(html, 'value-payroll-insurance-salary-2'), money(0));
  assert.equal(remainingCell(html, 'value-payroll-insurance-salary-3'), '—');
  assert.doesNotMatch(render([]), /value-payroll-total-insurance-salary/);
});

test('advance employee filter shows only the selected employee type', () => {
  renderAdvanceSection = true;
  advanceFilter = 'shift';
  advanceLines = [
    { employeeId: 10, employeeName: 'Shift fixture', employeeType: 'shift', baseSalary: 0, daysWorked: 5, dailySalary: 100, totalSalary: 500, advanceAmount: 400, paid: false },
    { employeeId: 11, employeeName: 'Office fixture', employeeType: 'office', baseSalary: 1000, daysWorked: 20, dailySalary: 0, totalSalary: 1000, advanceAmount: 700, paid: false },
  ];
  const html = render([]);
  assert.match(html, /data-testid="select-payroll-advance-employee-filter"/);
  assert.match(html, /<option value="shift"[^>]*>Ээлжийн<\/option>/);
  assert.match(html, /Shift fixture/);
  assert.doesNotMatch(html, /Office fixture/);
  assert.match(html, new RegExp(money(400)));

  const filter = pageModule.exports.filterPayrollAdvanceLines;
  assert.deepEqual(filter(advanceLines, 'all').map((line) => line.employeeType), ['shift', 'office']);
  assert.deepEqual(filter(advanceLines, 'office').map((line) => line.employeeType), ['office']);
  assert.deepEqual(filter([], 'shift'), []);
  renderAdvanceSection = false;
  advanceFilter = 'all';
  advanceLines = [];
});

test('advance shift filter uses plans in the advance period and totals only matching employees', () => {
  renderAdvanceSection = true;
  advanceFilter = 'all';
  advanceShiftFilter = '1';
  advanceLines = [
    { employeeId: 10, employeeName: 'Early shift', employeeType: 'shift', advanceAmount: 250000 },
    { employeeId: 20, employeeName: 'Other shift', employeeType: 'shift', advanceAmount: 700000 },
    { employeeId: 30, employeeName: 'Later assignment', employeeType: 'shift', advanceAmount: 900000 },
  ];
  shiftPlans = [
    { employeeId: 10, shiftId: 1, date: '2026-09-03' },
    { employeeId: 10, shiftId: 1, date: '2026-09-05' },
    { employeeId: 20, shiftId: 2, date: '2026-09-03' },
    { employeeId: 30, shiftId: 1, date: '2026-09-16' },
  ];
  try {
    const html = render([]);
    assert.match(html, /select-payroll-advance-shift-filter/);
    assert.match(html, /Нэгдүгээр ээлж/);
    assert.match(html, /Early shift/);
    assert.doesNotMatch(html, /Other shift|Later assignment/);
    assert.match(html, new RegExp(money(250000)));
    advanceShiftFilter = '2';
    const second = render([]);
    assert.match(second, /Other shift/);
    assert.doesNotMatch(second, /Early shift|Later assignment/);
    advanceShiftFilter = 'all';
    assert.match(render([]), /Later assignment/);
  } finally {
    advanceShiftFilter = 'all';
    advanceFilter = 'all';
    renderAdvanceSection = false;
    shiftPlans = [];
    advanceLines = [];
  }
});

test('advance shift filtering handles cross-month periods, boundaries and combined employee type filters', () => {
  const filter = pageModule.exports.filterPayrollAdvanceLines;
  const fixtures = [{ employeeId: 1, employeeType: 'shift' }, { employeeId: 2, employeeType: 'office' }];
  const plans = [
    { employeeId: 1, shiftId: 4, date: '2026-08-31' },
    { employeeId: 2, shiftId: 4, date: '2026-09-05' },
    { employeeId: 1, shiftId: 5, date: '2026-09-06' },
  ];
  assert.deepEqual(Array.from(filter(fixtures, 'all', '4', plans, '2026-08-31', '2026-09-05'), l => l.employeeId), [1, 2]);
  assert.deepEqual(Array.from(filter(fixtures, 'shift', '4', plans, '2026-08-31', '2026-09-05'), l => l.employeeId), [1]);
  assert.equal(filter(fixtures, 'all', '5', plans, '2026-08-31', '2026-09-05').length, 0);
  assert.equal(filter(fixtures, 'all', '99', plans).length, 0);
});

test('advance details retain full saved numbers and missing accounts', () => {
  renderAdvanceSection = true;
  advanceLines = [
    { employeeId: 1, employeeName: 'Account fixture', employeeType: 'office', bankAccountNumber: 'MN000000000000000002', advanceAmount: 100 },
    { employeeId: 2, employeeName: 'No account fixture', employeeType: 'shift', advanceAmount: 200 },
  ];
  try {
    const html = render([]);
    assert.match(html, /Дансны дугаар/);
    assert.equal(remainingCell(html, 'value-advance-bank-account-1'), 'MN000000000000000002');
    assert.equal(remainingCell(html, 'value-advance-bank-account-2'), 'Бүртгээгүй');
    assert.doesNotMatch(html, /Нийт олгох урьдчилгаа/);
  } finally {
    renderAdvanceSection = false;
    advanceLines = [];
  }
});

test('adjustment shows the full recipient account without truncation or masking', () => {
  const renderAdjustment = (account) => renderToStaticMarkup(React.createElement(pageModule.exports.AdjustmentFixture, {
    line: { ...baseLine, bankAccountNumber: account }, month: '2026-09', onClose() {},
  }));
  const account = 'MN000000000000000002';
  const html = renderAdjustment(account);
  const accountCell = html.match(/<p[^>]*data-testid="value-payroll-bank-account"[^>]*>([^<]*)<\/p>/);
  assert.equal(accountCell[1], account);
  assert.match(accountCell[0], /break-all/);
  assert.doesNotMatch(accountCell[0], /truncate|\*|ellipsis/);
  assert.match(renderAdjustment(''), /Бүртгээгүй/);
  assert.match(renderAdjustment('001234567890'), />001234567890<\/p>/);
});

test('advance payroll section exports only the advance salary Excel table', () => {
  renderAdvanceSection = true;
  advanceLines = [
    { employeeId: 1, employeeName: 'Advance fixture', employeeType: 'office', advanceAmount: 500000, paid: false },
  ];
  try {
    const html = render([]);
    assert.match(html, /data-testid="button-download-advance-workbook"/);
    assert.match(html, /Урьдчилгаа цалин · Excel/);
    assert.doesNotMatch(html, /data-testid="button-download-payroll-workbook"/);
    assert.doesNotMatch(html, /data-testid="button-download-insurance-report"/);
  } finally {
    renderAdvanceSection = false;
    advanceLines = [];
  }
});
