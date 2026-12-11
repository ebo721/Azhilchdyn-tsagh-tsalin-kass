import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { after, it } from "node:test";
import { db, pool, usersTable } from "@workspace/db";
import app from "../app.js";
import { createStaffSession, hrCookie } from "./hr-session.js";
import { getPayrollAdvanceSummary } from "./payroll-calc-helpers.js";
import { GetPayrollAdvanceResponse } from "@workspace/api-zod";
import { readMonthlyPayroll } from "./payroll-balance-store.js";
import { readPayrollAdvanceRegister } from "./payroll-advance-register.js";
import { readPayrollRegister } from "./payroll-register.js";

after(() => pool.end());

it("isolated HTTP/SQL: annual defaults, CRUD, role guards, dirty flags, closed months and five_two employees", async t => {
  const schema = `holiday_test_${Date.now()}`;
  const client = await pool.connect();
  const query = client.query.bind(client);
  await query(`CREATE SCHEMA ${schema}`);
  const server = app.listen(0);
  try {
    for (const table of ["users", "employees", "employee_salary_history", "attendance", "payroll_adjustments",
      "payroll_advance_approvals", "payroll_schedule_settings", "payroll_opening_balances"]) {
      await query(`CREATE TABLE ${schema}.${table} (LIKE public.${table} INCLUDING ALL);
        CREATE SEQUENCE ${schema}.${table}_id_seq OWNED BY ${schema}.${table}.id;
        ALTER TABLE ${schema}.${table} ALTER COLUMN id SET DEFAULT nextval('${schema}.${table}_id_seq')`);
    }
    for (const table of ["payroll_month_balances", "payroll_month_closures", "login_sessions", "public_holidays", "payroll_attendance_snapshots"]) {
      await query(`CREATE TABLE ${schema}.${table} (LIKE public.${table} INCLUDING ALL)`);
    }
    await query(`SET search_path TO ${schema}`);
    t.mock.method(pool, "connect", (() => Promise.resolve({ query, release() {} } as unknown as typeof client)) as typeof pool.connect);
    t.mock.method(pool, "query", query as typeof pool.query);
    await query(`INSERT INTO users (id, username, normalized_username, role, password_hash, menu_paths)
      VALUES (1,'holiday-admin','holiday-admin','admin','invalid-test-hash',null),
      (2,'holiday-reader','holiday-reader','hr','invalid-test-hash',ARRAY['/public-holidays']),
      (3,'holiday-no-access','holiday-no-access','hr','invalid-test-hash',ARRAY['/employees'])`);
    const users = await db.select().from(usersTable);
    const cookies = users.map(user => `${hrCookie.name}=${createStaffSession(user)}`);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
    const request = (path: string, method = "GET", body?: object, userId = 1) => fetch(base + path, {
      method, headers: { Cookie: cookies[userId - 1], "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    let response = await request("/public-holidays?year=2026");
    assert.equal(response.status, 200);
    const defaults = await response.json() as Array<{ id: string; date: string; name: string; enabled: boolean; officeRest: boolean; shiftRest: boolean; fiveTwoRest: boolean }>;
    assert.equal(defaults.length, 16);
    assert.equal((await query("SELECT count(*) FROM public_holidays")).rows[0].count, "0", "GET creates no configuration rows");
    assert.equal((await request("/public-holidays?year=bad")).status, 400);
    assert.equal((await request("/public-holidays?year=2026", "GET", undefined, 2)).status, 200);
    assert.equal((await request("/public-holidays?year=2026", "GET", undefined, 3)).status, 403);
    const input = { date: "2026-10-01", name: "Fixture paid rest", enabled: true, officeRest: true, shiftRest: false, fiveTwoRest: true };
    assert.equal((await request("/public-holidays", "POST", input, 2)).status, 403);
    assert.equal((await request("/public-holidays", "POST", { ...input, date: "2026-02-30" })).status, 400);
    assert.equal((await request("/public-holidays", "POST", { ...input, name: " " })).status, 400);
    assert.equal((await request("/public-holidays", "POST", { ...input, officeRest: "false" })).status, 400);
    await query(`INSERT INTO employees (id,name,role,employee_type,salary_type,base_salary,payroll_tax_exempt,joined_at,pay_frequency)
      VALUES (1,'Holiday 5/2 fixture','Test','five_two','monthly',2200000,true,'2026-01-01','twice')`);
    await query(`INSERT INTO employee_salary_history
      (employee_id,effective_from,employee_type,salary_type,base_salary,payroll_tax_exempt,pay_frequency)
      VALUES (1,'2026-01-01','five_two','monthly',2200000,true,'twice')`);
    await query(`INSERT INTO payroll_month_balances(month,period_start,period_end,lines)
      VALUES ('2026-10','2026-10-01','2026-10-31','[{"employeeId":1,"movement":100,"balanceAmount":100}]')`);
    await query(`UPDATE payroll_month_balances SET dirty_employee_ids='[9]', earnings_dirty_employee_ids='[9]' WHERE month='2026-10'`);
    response = await request("/public-holidays", "POST", input);
    assert.equal(response.status, 201);
    const created = await response.json() as { id: string };
    let balance = (await query("SELECT * FROM payroll_month_balances WHERE month='2026-10'")).rows[0];
    assert.equal(balance.dirty, true); assert.deepEqual(balance.earnings_dirty_employee_ids, [1, 9], "prior invalidation IDs are retained");
    assert.deepEqual(balance.lines, [{ employeeId: 1, movement: 100, balanceAmount: 100 }], "settings never recalculate saved money");
    response = await request(`/public-holidays/${created.id}`, "PUT", { ...input, name: "Updated fixture" });
    assert.equal(response.status, 200);
    assert.equal((await response.json() as { name: string }).name, "Updated fixture");
    assert.equal((await request("/public-holidays/missing", "PUT", input)).status, 404);
    // Rest policies follow the same named holiday in later years, not a copied lunar date.
    const newYear = defaults.find(h => h.id === "2026-new-year")!;
    assert.equal((await request(`/public-holidays/${newYear.id}`, "PUT", { ...newYear, shiftRest: false })).status, 200);
    const nextYear = await (await request("/public-holidays?year=2027")).json() as typeof defaults;
    assert.equal(nextYear.find(h => h.id === "2027-new-year")!.shiftRest, false);
    assert.equal(nextYear.find(h => h.id === "2027-tsagaan-sar-1")!.date, "2027-02-07");
    // A closed future payroll period also prevents changing its inherited policy.
    await query(`INSERT INTO payroll_month_closures(month,payroll,advance,closed_by)
      VALUES ('2027-01','{"periodStart":"2027-01-01","periodEnd":"2027-01-31"}','{}',1)`);
    assert.equal((await request(`/public-holidays/${newYear.id}`, "PUT", { ...newYear, shiftRest: true })).status, 409);
    await query(`DELETE FROM payroll_month_closures WHERE month='2027-01'`);
    // A saved cross-month period is checked by its real dates, not date.slice(0, 7).
    await query(`INSERT INTO payroll_month_closures(month,payroll,advance,closed_by)
      VALUES ('2026-11','{"periodStart":"2026-10-26","periodEnd":"2026-11-25"}','{}',1)`);
    assert.equal((await request("/public-holidays", "POST", { ...input, date: "2026-10-26" })).status, 409);
    assert.equal((await request(`/public-holidays/${created.id}`, "PUT", { ...input, date: "2026-10-26" })).status, 409);
    // Actual employee API includes the new category; hour balance subtracts one paid rest weekday.
    response = await request("/employees");
    assert.equal(response.status, 200);
    assert.equal((await response.json() as Array<{ employeeType: string }>)[0].employeeType, "five_two");
    response = await request("/hour-balance?month=2026-10");
    assert.equal(response.status, 200);
    assert.equal((await response.json() as Array<{ expectedWorkDays: number }>)[0].expectedWorkDays, 21);
    const advance = GetPayrollAdvanceResponse.parse(await getPayrollAdvanceSummary("2026-10"));
    assert.equal(advance.lines[0].employeeType, "five_two");
    assert.equal(advance.lines[0].daysWorked, 0);
    assert.equal(advance.lines[0].advanceAmount, 1_100_000);
    await query(`INSERT INTO payroll_opening_balances(month,lines,note,confirmed_by)
      VALUES ('2026-09','[]','Isolated debt-free fixture',1)`);
    await query(`INSERT INTO payroll_month_balances(month,period_start,period_end,lines)
      VALUES ('2026-09','2026-09-01','2026-09-30','[]')`);
    await query(`INSERT INTO attendance(employee_id,date,clock_in,clock_out,hours,status) VALUES (1,'2026-10-02','08:00','16:00',8,'present')`);
    await query(`INSERT INTO payroll_adjustments(employee_id,month,paid_amount,payment_date)
      VALUES (1,'2026-10',50000,'2026-10-02')`);
    const calculated = await readMonthlyPayroll("2026-10");
    // 22 weekdays minus 1 weekday holiday = 21 expected workdays -> 2,200,000 / 21 = 104,761.90 per day.
    assert.equal(calculated.lines[0].gross, 104761.9, "DB-backed calculation divides monthly salary by holiday-adjusted expected workdays");
    assert.equal(calculated.lines[0].daysWorked, 1);
    assert.equal(calculated.lines[0].paidAmount, 50000);
    assert.equal(calculated.lines[0].remainingAmount, 54761.9);
    await query(`INSERT INTO payroll_attendance_snapshots(month,payroll,advance) VALUES ('2026-10',$1,$2)`,
      [JSON.stringify(calculated), JSON.stringify(advance)]);
    assert.equal((await readPayrollAdvanceRegister("2026-10")).lines[0].employeeId, 1, "advance register includes eligible employee");
    assert.equal((await readPayrollRegister("2026-10")).lines[0].employeeId, 1);
    // Even an earlier zero-earnings snapshot must expose a worked employee
    // so the user can explicitly pull their newly entitled earnings.
    const zero = { ...calculated, lines: calculated.lines.map(line => ({ ...line, gross: 0, daysWorked: 0 })) };
    await query(`UPDATE payroll_attendance_snapshots SET payroll=$1 WHERE month='2026-10'`, [JSON.stringify(zero)]);
    assert.equal((await readPayrollRegister("2026-10")).lines[0].employeeId, 1);
    // Disabling a holiday restores the full weekday count while retaining the saved ledger.
    assert.equal((await request(`/public-holidays/${created.id}`, "PUT", { ...input, enabled: false })).status, 200);
    response = await request("/hour-balance?month=2026-10");
    assert.equal((await response.json() as Array<{ expectedWorkDays: number }>)[0].expectedWorkDays, 22);
    balance = (await query("SELECT * FROM payroll_month_balances WHERE month='2026-10'")).rows[0];
    assert.deepEqual(balance.lines, [{ employeeId: 1, movement: 54761.9, balanceAmount: 54761.9 }], "holiday edit leaves saved earnings and payment ledger unchanged");
    assert.equal(balance.dirty, true);
    // Forward SQL is idempotent in this isolated schema, never public DDL.
    await query(readFileSync(new URL("../../../../lib/db/migrations/20261201_public_holidays.sql", import.meta.url), "utf8"));
    assert.equal((await query("SELECT count(*) FROM public_holidays WHERE id=$1", [created.id])).rows[0].count, "1");
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    t.mock.restoreAll();
    await query("SET search_path TO public");
    await query(`DROP SCHEMA ${schema} CASCADE`);
    client.release();
  }
});
