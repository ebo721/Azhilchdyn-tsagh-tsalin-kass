import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { AddressInfo } from "node:net";
import { pool } from "@workspace/db";
import app from "../app.js";
import { createStaffSession, hrCookie } from "../lib/hr-session.js";

after(() => pool.end());

test("employee create/edit HTTP boundary enforces canonical identity without rewriting payroll or display labels", async t => {
  const host = (url: string) => new URL(url).hostname.replace("-pooler", "");
  if (!process.env.DATABASE_URL || (process.env.PRODUCTION_DATABASE_URL &&
    host(process.env.DATABASE_URL) === host(process.env.PRODUCTION_DATABASE_URL))) throw new Error("Development database required");
  const schema = `employee_identity_${Date.now()}`;
  const client = await pool.connect();
  const query = client.query.bind(client);
  const server = app.listen(0);
  try {
    await query(`CREATE SCHEMA ${schema}`);
    for (const table of ["users", "employees", "employee_salary_history"]) {
      await query(`CREATE TABLE ${schema}.${table} (LIKE public.${table} INCLUDING ALL)`);
    }
    await query(`CREATE SEQUENCE ${schema}.employee_ids START 900000;
      ALTER TABLE ${schema}.employees ALTER COLUMN id SET DEFAULT nextval('${schema}.employee_ids')`);
    await query(`SET search_path TO ${schema}`);
    t.mock.method(pool, "query", query as typeof pool.query);
    t.mock.method(pool, "connect", (() => Promise.resolve({ query, release() {} } as unknown as typeof client)) as typeof pool.connect);
    await query("INSERT INTO users (id, username, normalized_username, role, password_hash) VALUES (1,'identity-fixture','identity-fixture','admin','invalid')");
    const cookie = `${hrCookie.name}=${createStaffSession({ id: 1, role: "admin", tokenVersion: 1 })}`;
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/employees`;
    const request = (path: string, method: string, body: unknown) => fetch(`${base}${path}`, {
      method, headers: { "Content-Type": "application/json", Cookie: cookie }, body: JSON.stringify(body),
    });
    const profile = { givenName: "Бат", clanName: "Боржигон", parentName: "Дорж", registrationNumber: "УБ00123456",
      insuranceTypeCode: "01001", occupationCode: "0000-00", citizenship: "Монгол", email: "" };
    const input = { role: "Ажилтан", phone: "00123456", socialInsuranceProfile: profile, employeeType: "office",
      baseSalary: 2000000, socialInsuranceSalary: 1000000, payrollTaxExempt: false, payFrequency: "twice",
      monthlyExpectedWorkDays: 0, joinedAt: "2026-01-01" };
    for (const key of ["givenName", "registrationNumber"]) {
      const response = await request("", "POST", { ...input, socialInsuranceProfile: { ...profile, [key]: "" } });
      assert.equal(response.status, 400);
    }
    const { clanName: _clanName, ...withoutClan } = profile;
    const noClan = await request("", "POST", { ...input, socialInsuranceProfile: { ...withoutClan, registrationNumber: "УБ00123457" } });
    assert.equal(noClan.status, 201, await noClan.clone().text());
    assert.equal(((await noClan.json() as { socialInsuranceProfile: { clanName?: string } }).socialInsuranceProfile.clanName ?? ""), "");
    assert.equal((await request("", "POST", { ...input, phone: "" })).status, 400);
    assert.equal((await request("", "POST", { ...input, socialInsuranceProfile: undefined })).status, 400);
    const created = await request("", "POST", { ...input, name: "Old caller's label" });
    assert.equal(created.status, 201, await created.clone().text());
    const employee = await created.json() as { id: number; name: string; phone: string };
    assert.equal(employee.name, "Бат");
    assert.equal(employee.phone, "00123456");
    const financialBefore = (await query("SELECT * FROM employee_salary_history ORDER BY id")).rows;
    await query("UPDATE employees SET name='Д.Бат' WHERE id=$1", [employee.id]);
    const bad = await request(`/${employee.id}`, "PATCH", { socialInsuranceProfile: { ...profile, givenName: "Болд" } });
    assert.equal(bad.status, 422);
    assert.ok((await bad.json() as { fields: Record<string, string> }).fields.identityReviewed);
    const saved = await request(`/${employee.id}`, "PATCH", { socialInsuranceProfile: { ...profile, givenName: "Болд" }, identityReviewed: true });
    assert.equal(saved.status, 200, await saved.clone().text());
    const updated = await saved.json() as { name: string; socialInsuranceProfile: typeof profile };
    assert.equal(updated.name, "Д.Бат");
    assert.equal(updated.socialInsuranceProfile.givenName, "Болд");
    assert.deepEqual((await query("SELECT * FROM employee_salary_history ORDER BY id")).rows, financialBefore);
    assert.equal((await request("", "POST", input)).status, 422, "duplicate registration is rejected atomically");
    assert.equal((await request(`/${employee.id}`, "PATCH", { phone: "" })).status, 400);
    assert.equal((await request(`/${employee.id}`, "PATCH", { name: "overwrite label" })).status, 422);
    await query("UPDATE employees SET social_insurance_profile=NULL WHERE id=$1", [employee.id]);
    assert.equal((await request(`/${employee.id}`, "PATCH", { role: "Updated" })).status, 422, "legacy incomplete identity cannot be saved by bypassing the editor");
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    t.mock.restoreAll();
    await query("RESET search_path");
    await query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    client.release();
  }
});
