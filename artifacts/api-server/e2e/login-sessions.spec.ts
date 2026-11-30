import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { db, pool, usersTable, loginSessionsTable } from "@workspace/db";
import { inArray } from "drizzle-orm";
import { hashPassword } from "../src/lib/hr-session.js";

const prefix = `login-ui-${randomUUID().slice(0, 8)}`;
const password = "Fixture-password-123";
const ids: number[] = [];
test.beforeAll(async () => {
  const passwordHash = await hashPassword(password);
  for (const role of ["admin", "accountant"]) {
    const [user] = await db.insert(usersTable).values({
      username: `${prefix}-${role}`, normalizedUsername: `${prefix}-${role}`, passwordHash, role,
    }).returning();
    ids.push(user.id);
  }
});
test.afterAll(async () => {
  if (ids.length) {
    await db.delete(loginSessionsTable).where(inArray(loginSessionsTable.userId, ids));
    await db.delete(usersTable).where(inArray(usersTable.id, ids));
  }
  await pool.end();
});
for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
  test(`admin sees tracked login and filters on ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    expect((await page.request.post("/api/auth/login", { data: { username: `${prefix}-admin`, password } })).status()).toBe(200);
    await page.goto("/users");
    await page.getByTestId("button-settings-logins").click();
    await page.getByTestId("input-login-sessions-username").fill(prefix);
    await expect(page.getByTestId("section-login-sessions")).toContainText(`${prefix}-admin`);
    await page.getByTestId("select-login-sessions-status").selectOption("active");
    await expect(page.getByTestId("section-login-sessions")).toContainText("Нэвтэрсэн хэвээр");
    await expect(page.getByTestId("section-login-sessions")).toContainText("IP тодорхойгүй");
    await page.getByTestId("select-login-sessions-role").selectOption("accountant");
    await expect(page.getByText("Нэвтрэлт олдсонгүй", { exact: true })).toBeVisible();
    await page.getByTestId("select-login-sessions-role").selectOption("admin");
    await expect(page.getByTestId("section-login-sessions")).toContainText(`${prefix}-admin`);
    await page.reload();
    await page.getByTestId("button-settings-logins").click();
    await expect(page.getByTestId("section-login-sessions")).toContainText(`${prefix}-admin`);
    const overflow = await page.evaluate("document.documentElement.scrollWidth > window.innerWidth + 1");
    expect(overflow).toBe(false);
  });
}
test("accountant cannot see the monitoring UI or API", async ({ page }) => {
  expect((await page.request.post("/api/auth/login", { data: { username: `${prefix}-accountant`, password } })).status()).toBe(200);
  expect((await page.request.get("/api/users/login-sessions")).status()).toBe(403);
  await page.goto("/users");
  await expect(page.getByTestId("button-settings-logins")).toHaveCount(0);
});
