import { test, expect } from '@playwright/test';

for (const width of [1360, 402]) {
  test(`reconnect salary with explicit receivable confirmation at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 920 });
    const bank = { id: 76543, transactionAt: '2026-11-06T08:00:00Z', type: 'expense', amount: 3186000,
      accountId: 60, accountCode: '6000', accountName: 'Цалингийн зардал', account: 'Test bank',
      counterparty: 'Тест ажилтан', description: 'Тест ажилтан цалин', cashTransactionId: null as number | null,
      journalEntryId: null as number | null, transferredAt: null as string | null, internalTransfer: null,
      unclearAt: null, createdAt: '2026-11-06T08:00:00Z' };
    const salary = { id: 76544, type: 'expense', category: 'Цалин', subcategory: null,
      accountId: 60, accountCode: '6000', accountName: 'Цалингийн зардал',
      description: 'Тест ажилтан · 2026-10 сарын цалин', amount: 2500000, date: '2026-11-06',
      incomeMonth: null, transactionKind: 'payroll', score: 95, overpaymentAmount: 686000,
      bankTransactionId: null as number | null, bankVerifiedAt: null as string | null,
      journalEntryId: null as number | null, createdAt: '2026-11-06T08:00:00Z', editable: false };
    let linked = false;
    const writes: unknown[] = [];
    await page.route('**/api/**', async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() === 'POST' && path === `/api/bank-transactions/${bank.id}/link-cash`) {
        writes.push(request.postDataJSON());
        linked = true;
        Object.assign(bank, { cashTransactionId: salary.id, journalEntryId: 76546, transferredAt: '2026-11-29T08:00:00Z' });
        Object.assign(salary, { bankTransactionId: bank.id, journalEntryId: 76546, bankVerifiedAt: '2026-11-29T08:00:00Z' });
        return route.fulfill({ json: bank });
      }
      const excess = { ...salary, id: 76545, amount: 686000, description: 'Тест ажилтан · Цалингийн илүү шилжүүлэлт',
        category: 'Авлага', transactionKind: 'payroll_overpayment', accountId: 12, accountCode: '1200', accountName: 'Авлага' };
      return route.fulfill({ json:
        path === '/api/auth/me' ? { authenticated: true, id: 1, username: 'payroll-excess-ui', role: 'admin' } :
        path === '/api/bank-transactions' ? (linked ? [] : [bank]) :
        path === `/api/bank-transactions/${bank.id}/cash-suggestions` ? (linked ? [] : [salary]) :
        path === '/api/chart-of-accounts' ? [{ id: 60, code: '6000', name: 'Цалингийн зардал', type: 'expense', normalBalance: 'debit', isActive: true }] :
        path === '/api/cash/transactions' ? (linked ? [salary, excess] : [salary]) :
        path === `/api/cash/transactions/${excess.id}` ? { cashTransaction: excess, bankTransaction: bank } :
        path === '/api/cash/summary' ? { totalIncome: 0, totalExpense: linked ? 3186000 : 2500000, balance: -3186000 } :
        [],
      });
    });
    await page.goto(`/bank-transactions?transactionId=${bank.id}`);
    await page.getByTestId(`button-transfer-bank-transaction-${bank.id}`).click();
    const card = page.getByTestId(`card-bank-cash-suggestion-${salary.id}`);
    await expect(card.getByTestId(`payroll-overpayment-${salary.id}`)).toContainText('Ажилтны авлага болох зөрүү');
    await expect(card).toContainText('686');
    await expect(card).toContainText('2,500,000');
    await expect(card).toContainText('3,186,000');
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `../../generated-artifacts/payroll-overpayment-${width}.png` });
    page.once('dialog', async dialog => { await dialog.dismiss(); });
    await card.getByTestId(`button-link-bank-transaction-to-cash-${salary.id}`).click();
    expect(writes).toHaveLength(0);
    page.once('dialog', async dialog => {
      expect(dialog.message()).toContain('686,000');
      await dialog.accept();
    });
    await card.getByTestId(`button-link-bank-transaction-to-cash-${salary.id}`).click();
    await expect(card).toHaveCount(0);
    expect(writes).toEqual([{ cashTransactionId: salary.id, overpaymentToReceivable: true }]);
    await page.reload();
    await expect(page.getByTestId(`row-bank-transaction-${bank.id}`)).toHaveCount(0);
    await page.goto('/cash');
    await page.getByTestId('input-cash-filter-month').fill('2026-11');
    const view = page.getByTestId('button-view-cash-76545');
    await expect(view).toBeVisible();
    await view.click();
    await expect(page.getByText('Тест ажилтан · Цалингийн илүү шилжүүлэлт').last()).toBeVisible();
    expect(writes).toHaveLength(1);
  });
}
