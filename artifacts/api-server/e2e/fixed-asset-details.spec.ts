import { test, expect } from '@playwright/test';
import type { FixedAsset, NewFixedAssetBankPurchaseInput } from '@workspace/api-zod';

for (const width of [1360, 402]) {
  test(`${width}px: bank asset metadata survives navigation and editing, with conditional depreciation fields`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const assets: FixedAsset[] = [];
    const writes: Array<{ path: string; data: unknown }> = [];
    let linked = false;
    const row = { id: 99191, date: '2026-11-29', transactionAt: '2026-11-29T10:00:00Z',
      type: 'expense', amount: 360000, description: 'Компьютер', counterparty: 'Тест нийлүүлэгч',
      suggestedAccountId: 18, suggestedAccountName: 'Үндсэн хөрөнгө' };
    await page.route('**/api/**', async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() === 'POST' && path.endsWith('/link-fixed-asset')) {
        const data = request.postDataJSON() as NewFixedAssetBankPurchaseInput;
        writes.push({ path, data });
        linked = true;
        assets.push({ id: 77, ...data, assetCode: 'FA-000077', purchased: true, totalAmount: 360000,
          details: { ...data.details, responsibleName: 'Тест хариуцагч' }, bankTransactionId: row.id,
          bookValue: 360000, monthlyDepreciation: 5000, createdAt: '2026-11-29T10:00:00Z' });
        return route.fulfill({ json: { bankTransactionId: row.id, fixedAssetId: 77, cashTransactionId: 80, journalEntryId: 81 } });
      }
      if (request.method() === 'PUT' && path === '/api/fixed-assets/77') {
        const data = request.postDataJSON();
        writes.push({ path, data });
        Object.assign(assets[0], data, { monthlyDepreciation: null });
        return route.fulfill({ json: assets[0] });
      }
      return route.fulfill({ json:
        path === '/api/auth/me' ? { authenticated: true, id: 1, username: 'asset-ui', role: 'admin' } :
        path === '/api/bank-transactions/journal-review' ? (linked ? [] : [row]) :
        path === '/api/chart-of-accounts' ? [{ id: 18, code: '1800', name: 'Үндсэн хөрөнгө', type: 'asset', normalBalance: 'debit', isActive: true }] :
        path === '/api/employees' ? [{ id: 7, name: 'Тест хариуцагч', status: 'active', role: 'Тест' }] :
        path === '/api/fixed-assets' ? assets : [],
      });
    });
    await page.goto('/bank-transactions/journal-review');
    await page.getByTestId(`button-approve-suggestion-${row.id}`).click();
    const panel = page.getByTestId(`bank-document-link-panel-${row.id}`);
    await panel.getByTestId('select-fixed-asset-category').selectOption('Компьютер');
    await panel.getByTestId('input-fixed-asset-location').fill('Үндсэн оффис');
    await panel.getByTestId('input-fixed-asset-responsible-search').fill('хариуцагч');
    await panel.getByTestId('select-fixed-asset-responsible').selectOption('7');
    await expect(panel.getByTestId('input-fixed-asset-useful-life')).toHaveCount(0);
    await panel.getByTestId('checkbox-fixed-asset-depreciation').check();
    await panel.getByTestId('input-fixed-asset-useful-life').fill('60');
    await panel.getByTestId('input-fixed-asset-depreciation-start').fill('2026-12');
    await panel.getByTestId('input-fixed-asset-salvage').fill('60000');
    await expect(panel.getByTestId('value-fixed-asset-monthly-depreciation')).toContainText('5,000');
    await expect(panel.getByTestId('value-fixed-asset-book-value')).toContainText('360,000');
    await panel.getByRole('button', { name: 'Шинэ эд хөрөнгө үүсгэж холбох', exact: true }).click();
    await expect(panel).toHaveCount(0);
    expect(writes).toHaveLength(1);
    expect((writes[0].data as NewFixedAssetBankPurchaseInput).details).toMatchObject({
      category: 'Компьютер', commissionedAt: '2026-11-29', location: 'Үндсэн оффис', responsibleEmployeeId: 7,
      depreciationEnabled: true, usefulLifeMonths: 60, depreciationStartMonth: '2026-12', salvageValue: 60000,
    });

    await page.goto('/fixed-assets');
    await expect(page.getByTestId('row-fixed-asset-77')).toContainText('FA-000077');
    await expect(page.getByTestId('row-fixed-asset-77')).toContainText('Үндсэн оффис');
    await expect(page.getByTestId('value-fixed-asset-book-77')).toContainText('360,000');
    await page.getByTestId('button-edit-fixed-asset-77').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByTestId('input-fixed-asset-useful-life')).toHaveValue('60');
    await expect(dialog.getByTestId('input-fixed-asset-depreciation-start')).toHaveValue('2026-12');
    await expect(dialog.getByTestId('input-fixed-asset-salvage')).toHaveValue('60000');
    await expect(dialog.getByTestId('select-fixed-asset-responsible')).toHaveValue('7');
    await dialog.getByTestId('checkbox-fixed-asset-depreciation').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `../../generated-artifacts/fixed-asset-details-${width}.png`, fullPage: true });
    await dialog.getByTestId('checkbox-fixed-asset-depreciation').uncheck();
    await expect(dialog.getByTestId('input-fixed-asset-useful-life')).toHaveCount(0);
    await dialog.getByTestId('button-save-fixed-asset').click();
    await expect(dialog).toHaveCount(0);
    expect(writes).toHaveLength(2);
    await page.reload();
    await page.getByTestId('button-edit-fixed-asset-77').click();
    await expect(page.getByTestId('checkbox-fixed-asset-depreciation')).not.toBeChecked();
    await expect(page.getByTestId('input-fixed-asset-useful-life')).toHaveCount(0);
    await expect(page.getByTestId('input-fixed-asset-location')).toHaveValue('Үндсэн оффис');
    expect(await page.evaluate('document.documentElement.scrollWidth <= innerWidth')).toBe(true);
  });
}
