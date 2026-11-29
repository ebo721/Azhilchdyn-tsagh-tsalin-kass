import { expect, test, type Page } from '@playwright/test';
import { mockInventoryUx } from './inventory-ux-fixtures';

async function session(page: Page, role: string, menuPaths?: string[], id = 1) {
  await page.route('**/api/payroll?*', route => {
    const month = new URL(route.request().url()).searchParams.get('month') ?? '2026-11';
    return route.fulfill({ json: { month, periodStart: `${month}-01`, periodEnd: `${month}-28`,
      advancePeriodEnd: `${month}-15`, advancePaymentDate: `${month}-15`, finalPaymentDate: `${month}-28`,
      lines: [], closedAt: null, openingBalanceMonth: '2026-01' } });
  });
  await page.route('**/api/auth/me', route => route.fulfill({
    json: { authenticated: true, id, role, username: 'navigation-fixture', menuPaths },
  }));
}
const groupIds = ['people', 'payroll', 'finance', 'inventory', 'meals', 'management'];

for (const width of [1440, 402]) {
  test(`${width}px: two levels, approved order, active links and remembered expansion`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await mockInventoryUx(page);
    await session(page, 'admin');
    await page.goto('/inventory?section=purchases');
    const phone = width < 1024;
    if (phone) await page.getByTestId('button-open-navigation').click();
    await expect(page.locator('[data-testid^="nav-group-"]')).toHaveCount(6);
    expect(await page.locator('[data-testid^="nav-group-"]').evaluateAll(nodes => nodes.map(n => n.getAttribute('data-testid'))))
      .toEqual(groupIds.map(id => `nav-group-${id}`));
    await expect(page.getByTestId('link-nav-Статистик')).toBeVisible();
    const stock = page.getByTestId('nav-inventory-children');
    await expect(stock.getByRole('link')).toHaveText(['Үлдэгдэл', 'Захиалга', 'Худалдан авалт', 'Зарлага', 'Харилцагч', 'Эд хөрөнгө']);
    await expect(page.getByTestId('link-nav-inventory-purchases')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('[aria-current="page"]')).toHaveCount(1);
    for (const id of groupIds.filter(id => id !== 'inventory')) await page.getByTestId(`button-toggle-nav-${id}`).click();
    await expect(page.getByTestId('nav-people-children').getByRole('link')).toHaveText(['Ажилчид', 'Ирц', 'Цагийн баланс', 'Ирцийн төхөөрөмж']);
    await expect(page.getByTestId('nav-finance-children').getByRole('link')).toHaveText(['Банкны гүйлгээ', 'Касс', 'Авлага, Өглөг', 'Үйл ажиллагааны зардал', 'Ерөнхий журнал']);
    await expect(page.getByTestId('nav-payroll-children').getByRole('link')).toHaveText(['Урьдчилгаа цалин', 'Сүүл цалин']);
    await expect(page.getByTestId('nav-meals-children').getByRole('link')).toHaveText(['Хоолны цэс', 'Хоолны хуваарь', 'Хоолны тоо']);
    await expect(page.getByTestId('nav-management-children').getByRole('link')).toHaveText(['Устгах хүсэлт', 'Хэрэглэгчийн тохиргоо']);
    await expect(page.locator('nav ul ul')).toHaveCount(0);
    const hrefs = await page.getByTestId('navigation-main').getByRole('link').evaluateAll(nodes => nodes.map(n => n.getAttribute('href')));
    expect(new Set(hrefs).size).toBe(hrefs.length);
    await page.getByTestId('button-toggle-nav-people').click();
    await page.reload();
    if (phone) await page.getByTestId('button-open-navigation').click();
    await expect(page.getByTestId('button-toggle-nav-people')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('button-toggle-nav-finance')).toHaveAttribute('aria-expanded', 'true');
    await page.getByTestId('button-toggle-nav-inventory').click();
    await page.reload();
    if (phone) await page.getByTestId('button-open-navigation').click();
    await expect(page.getByTestId('button-toggle-nav-inventory')).toHaveAttribute('aria-expanded', 'true');
    await page.getByTestId('link-nav-inventory-requests').click();
    await expect(page).toHaveURL(/section=requests/);
    if (phone) {
      await expect(page.getByTestId('button-navigation-overlay')).toHaveCount(0);
      await page.getByTestId('button-open-navigation').click();
    }
    await expect(page.getByTestId('link-nav-inventory-requests')).toHaveAttribute('aria-current', 'page');
    await page.goBack();
    await expect(page.getByTestId('link-nav-inventory-purchases')).toHaveAttribute('aria-current', 'page');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: `../../generated-artifacts/grouped-navigation-${width}.png`, fullPage: true });
  });
}

for (const [role, menus, expected] of [
  ['technologist', undefined, ['meals']],
  ['hr', ['/attendance/devices', '/hour-balance'], ['people']],
  ['warehouse', ['/fixed-assets'], ['inventory']],
  ['accountant', ['/payroll', '/cash'], ['payroll', 'finance']],
  ['viewer', ['/inventory', '/users'], ['inventory']],
  ['admin', ['/users'], ['management']],
] as const) {
  test(`${role}: empty groups hidden and existing role ceiling preserved`, async ({ page }) => {
    await mockInventoryUx(page);
    await session(page, role, menus ? [...menus] : undefined);
    await page.goto('/inventory');
    await expect(page.locator('[data-testid^="nav-group-"]')).toHaveCount(expected.length);
    expect(await page.locator('[data-testid^="nav-group-"]').evaluateAll(nodes => nodes.map(n => n.getAttribute('data-testid'))))
      .toEqual(expected.map(id => `nav-group-${id}`));
    await expect(page.getByTestId('link-nav-Статистик')).toHaveCount(0);
    if (role !== 'admin') await expect(page.getByTestId('nav-group-management')).toHaveCount(0);
  });
}

test('expansion is isolated by account and invalid saved state is harmless', async ({ page }) => {
  await mockInventoryUx(page);
  await session(page, 'admin');
  await page.goto('/inventory');
  await page.getByTestId('button-toggle-nav-finance').click();
  await session(page, 'admin', undefined, 2);
  await page.reload();
  await expect(page.getByTestId('button-toggle-nav-finance')).toHaveAttribute('aria-expanded', 'false');
  await page.evaluate(() => localStorage.setItem('staff-ops:navigation:v1:admin:2', '{invalid'));
  await page.reload();
  await expect(page.getByTestId('button-toggle-nav-inventory')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId('button-toggle-nav-finance')).toHaveAttribute('aria-expanded', 'false');
});
