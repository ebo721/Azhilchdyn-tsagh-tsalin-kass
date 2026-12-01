import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { eq, like } from "drizzle-orm";
import { db, pool, publicHolidaysTable, usersTable } from "@workspace/db";
import { createStaffSession, hrCookie } from "../src/lib/hr-session.js";

const prefix = `holiday-ui-${randomUUID()}`;
let user: typeof usersTable.$inferSelect;
test.beforeAll(async () => {
  [user] = await db.insert(usersTable).values({
    username: prefix, normalizedUsername: prefix, passwordHash: "invalid-test-hash", role: "admin",
    menuPaths: ["/users", "/public-holidays", "/employees", "/attendance"],
  }).returning();
});
test.afterAll(async () => {
  try {
    await db.delete(publicHolidaysTable).where(like(publicHolidaysTable.name, `${prefix}%`));
    if (user) await db.delete(usersTable).where(eq(usersTable.id, user.id));
  } finally { await pool.end(); }
});
for (const width of [1440, 390]) {
  test(`holiday settings create/edit/persist at ${width}px`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.context().addCookies([{ name: hrCookie.name, value: createStaffSession(user), url: baseURL! }]);
    await page.goto("/public-holidays");
    await page.getByTestId("input-holiday-year").fill("2091");
    await expect(page.getByTestId("row-holiday-2091-new-year")).toBeVisible();
    await page.getByTestId("button-add-holiday").click();
    const title = `${prefix}-${width}`;
    await page.getByTestId("input-holiday-date").fill("2091-10-09");
    await page.getByTestId("input-holiday-name").fill(title);
    await page.getByTestId("checkbox-holiday-shiftRest").uncheck();
    await page.getByTestId("button-save-holiday").click();
    await expect(page.getByText(title, { exact: true })).toBeVisible();
    const row = page.getByTestId("table-public-holidays").locator("tr").filter({ hasText: title });
    const id = (await row.getAttribute("data-testid"))!.replace("row-holiday-", "");
    await page.reload();
    await page.getByTestId("input-holiday-year").fill("2091");
    await expect(page.getByText(title, { exact: true })).toBeVisible();
    await page.getByTestId(`button-edit-holiday-${id}`).click();
    await expect(page.getByTestId("checkbox-holiday-shiftRest")).not.toBeChecked();
    await expect(page.getByTestId("checkbox-holiday-fiveTwoRest")).toBeChecked();
    await page.getByTestId("input-holiday-name").fill(`${title}-edited`);
    await page.getByTestId("button-save-holiday").click();
    await expect(page.getByText(`${title}-edited`, { exact: true })).toBeVisible();
    await page.screenshot({ path: `../../generated-artifacts/public-holidays-${width}.png`, fullPage: true });
    const saved = await db.select().from(publicHolidaysTable).where(eq(publicHolidaysTable.id, id));
    expect(saved[0].shiftRest).toBe(false);
    expect(saved[0].fiveTwoRest).toBe(true);
  });
}
