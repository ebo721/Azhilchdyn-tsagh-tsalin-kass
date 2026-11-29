import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { after, it } from "node:test";
import { db, pool, usersTable } from "@workspace/db";
import app from "../app.js";
import { createStaffSession, hrCookie } from "./hr-session.js";

after(() => pool.end());
type Line = { employeeId: number; daysWorked: number; gross: number; paidAmount: number; advanceAmount: number;
  remainingBalance: number; receivableDeduction?: number; receivableJournalEntryId?: number;
  payments?: Array<{ sequence: number; amount: number; date: string }> };

it("HTTP: historical attendance keeps inactive staff in both registers, excluding no-work staff", async t => {
  const schema = `inactive_roster_${Date.now()}`;
  const client = await pool.connect();
  const query = client.query.bind(client);
  await query(`CREATE SCHEMA ${schema}`);
  const server = app.listen(0);
  const statements: string[] = [];
  try {
    for (const table of ["users", "employees", "employee_salary_history", "attendance",
      "payroll_adjustments", "payroll_advance_approvals", "payroll_schedule_settings"]) {
      await query(`CREATE TABLE ${schema}.${table} (LIKE public.${table} INCLUDING ALL);
        CREATE SEQUENCE ${schema}.${table}_id_seq OWNED BY ${schema}.${table}.id;
        ALTER TABLE ${schema}.${table} ALTER COLUMN id SET DEFAULT nextval('${schema}.${table}_id_seq')`);
    }
    for (const migration of ["20261008_payroll_month_balances.sql", "20261010_payroll_attendance_snapshots.sql",
      "20261019_payroll_month_closures.sql", "20261022_payroll_opening_selective.sql"]) {
      await query(readFileSync(new URL(`../../../../lib/db/migrations/${migration}`, import.meta.url), "utf8")
        .replaceAll("public.", `${schema}.`));
    }
    await query(`SET search_path TO ${schema}`);
    const auditedQuery = ((config: { text: string } | string, values?: unknown[]) => {
      statements.push(typeof config === "string" ? config : config.text);
      return query(config as never, values as never);
    }) as typeof client.query;
    t.mock.method(pool, "connect", (() => Promise.resolve({ query: auditedQuery, release() {} } as unknown as typeof client)) as typeof pool.connect);
    t.mock.method(pool, "query", auditedQuery as typeof pool.query);
    await query("INSERT INTO users (id,username,normalized_username,role,password_hash) VALUES (1,'roster-test','roster-test','admin','invalid-test-hash')");
    await query("INSERT INTO payroll_schedule_settings (effective_from_month) VALUES ('0001-01')");
    await query(`INSERT INTO employees
      (id,name,role,employee_type,salary_type,base_salary,payroll_tax_exempt,joined_at,pay_frequency,status,inactive_at)
      VALUES
      (10,'Later inactive fixture','Test','shift','daily',100,true,'2024-01-01','twice','active',null),
      (11,'Mid-period inactive fixture','Test','shift','daily',100,true,'2024-01-01','twice','inactive','2024-01-10'),
      (12,'Previously inactive fixture','Test','shift','daily',100,true,'2023-01-01','twice','inactive','2023-12-31'),
      (13,'Inactive no attendance fixture','Test','shift','daily',100,true,'2024-01-01','twice','inactive','2024-02-01'),
      (14,'Active no attendance fixture','Test','shift','daily',100,true,'2024-01-01','twice','active',null),
      (15,'Second half only fixture','Test','shift','daily',100,true,'2024-01-01','twice','inactive','2024-02-01'),
      (16,'Leave only fixture','Test','shift','daily',100,true,'2024-01-01','twice','inactive','2024-02-01')`);
    await query(`INSERT INTO employee_salary_history
      (employee_id,effective_from,employee_type,salary_type,base_salary,payroll_tax_exempt,pay_frequency)
      SELECT id,joined_at,'shift','daily',100,true,'twice' FROM employees WHERE id BETWEEN 10 AND 16`);
    await query(`INSERT INTO attendance (employee_id,date,clock_in,clock_out,hours,status) VALUES
      (10,'2024-01-05','08:00','16:00',8,'present'),
      (10,'2024-01-15','08:00','16:00',8,'late'),
      (10,'2024-01-16','08:00','16:00',8,'present'),
      (11,'2024-01-05','08:00','16:00',8,'present'),
      (11,'2024-01-10','08:00','16:00',8,'present'),
      (11,'2024-01-11','08:00','16:00',8,'present'),
      (12,'2024-01-05','08:00','16:00',8,'present'),
      (15,'2024-01-20','08:00','16:00',8,'present'),
      (16,'2024-01-05','00:00','00:00',0,'leave'),
      (16,'2024-01-06','00:00','00:00',0,'absent')`);
    await query("INSERT INTO payroll_adjustments (employee_id,month,paid_amount) VALUES (10,'2024-01',25)");
    await query(`INSERT INTO payroll_opening_balances (month,lines,note,confirmed_by)
      VALUES ('2023-12','[]','Isolated fixture: no opening debt',1)`);
    await query(`INSERT INTO payroll_month_balances (month,period_start,period_end,lines,dirty)
      VALUES ('2023-12','2023-12-01','2023-12-31','[]',false)`);
    const [user] = await db.select().from(usersTable);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
    const cookie = `${hrCookie.name}=${createStaffSession(user)}`;
    const request = (path: string, body?: object) => fetch(base + path, {
      method: body ? "POST" : "GET", headers: { Cookie: cookie, "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    await t.test("inactive worked employees are reachable before the first pull and individual final refresh calculates their earned salary", async () => {
      statements.length = 0;
      const initial = await request("/payroll?month=2024-01");
      assert.equal(initial.status, 200, await initial.clone().text());
      const initialPayroll = await initial.json() as { lines: Array<Line & { calculationReady: boolean }> };
      assert.deepEqual(initialPayroll.lines.map(line => line.employeeId), [10, 11, 15]);
      assert.equal(initialPayroll.lines.find(line => line.employeeId === 11)?.calculationReady, false);
      assert.equal(initialPayroll.lines.find(line => line.employeeId === 15)?.calculationReady, false);
      assert.equal(statements.some(text => /\b(insert into|update |delete from)\b/i.test(text)), false);

      // This is the endpoint used for each row by the final register's “Цаг татах”.
      const refreshed = await request("/payroll/2024-01/employees/11/refresh", {});
      assert.equal(refreshed.status, 200, await refreshed.clone().text());
      const result = await refreshed.json() as { payroll: { lines: Array<Line & { calculationReady: boolean }> } };
      const employee = result.payroll.lines.find(line => line.employeeId === 11)!;
      assert.equal(employee.calculationReady, true);
      assert.equal(employee.daysWorked, 2);
      assert.equal(employee.gross, 200);
      assert.equal((await query("SELECT status FROM employees WHERE id=11")).rows[0].status, "inactive");
      assert.equal(Number((await query("SELECT paid_amount FROM payroll_adjustments WHERE employee_id=10 AND month='2024-01'")).rows[0].paid_amount), 25);

      const reopened = await request("/payroll?month=2024-01");
      assert.equal(reopened.status, 200);
      const saved = await reopened.json() as { lines: Line[] };
      assert.equal(saved.lines.find(line => line.employeeId === 11)?.gross, 200);
      assert.equal(saved.lines.find(line => line.employeeId === 11)?.daysWorked, 2);
    });
    const pull = await request("/payroll/pull-attendance", { month: "2024-01" });
    assert.equal(pull.status, 200, await pull.clone().text());
    const calculated = await pull.json() as { payroll: { lines: Line[] }; advance: { lines: Line[] } };
    assert.equal(calculated.advance.lines.find(line => line.employeeId === 11)?.advanceAmount, 200);
    assert.equal(calculated.payroll.lines.find(line => line.employeeId === 11)?.gross, 200);
    // Later deactivation must not erase already-saved historical earnings.
    await query("UPDATE employees SET status='inactive',inactive_at='2024-02-01' WHERE id=10");
    statements.length = 0;
    const finalResponse = await request("/payroll?month=2024-01");
    const advanceResponse = await request("/payroll-advance?month=2024-01");
    assert.equal(finalResponse.status, 200);
    assert.equal(advanceResponse.status, 200);
    const final = await finalResponse.json() as { lines: Line[] };
    const advance = await advanceResponse.json() as { lines: Line[] };
    assert.deepEqual(final.lines.map(line => line.employeeId), [10, 11, 15]);
    assert.deepEqual(advance.lines.map(line => line.employeeId), [10, 11]);
    assert.equal(final.lines.find(line => line.employeeId === 10)?.gross, 300);
    assert.equal(final.lines.find(line => line.employeeId === 10)?.paidAmount, 25);
    assert.equal(advance.lines.find(line => line.employeeId === 10)?.advanceAmount, 200);
    assert.equal(statements.filter(text => /\b(insert into|update |delete from)\b/i.test(text)).length, 0);
    const refreshed = await request("/payroll/pull-attendance", { month: "2024-01" });
    assert.equal(refreshed.status, 200, await refreshed.clone().text());
    const result = await refreshed.json() as { payroll: { lines: Line[] }; advance: { lines: Line[] } };
    assert.equal(result.advance.lines.find(line => line.employeeId === 10)?.advanceAmount, 200);
    assert.equal(result.payroll.lines.find(line => line.employeeId === 10)?.paidAmount, 25);
    const approved = await request("/payroll-advance/approve", {
      month: "2024-01", approvalDate: "2024-01-15",
      lines: [{ employeeId: 10, advanceAmount: 175 }, { employeeId: 11, advanceAmount: 180 }],
    });
    assert.equal(approved.status, 200, await approved.clone().text());
    const repulled = await request("/payroll/pull-attendance", { month: "2024-01" });
    assert.equal(repulled.status, 200, await repulled.clone().text());
    const recalculated = await repulled.json() as { advance: { approved: boolean; lines: Line[] } };
    assert.equal(recalculated.advance.approved, true);
    assert.equal(recalculated.advance.lines.find(line => line.employeeId === 10)?.advanceAmount, 200);
    const approvedRead = await request("/payroll-advance?month=2024-01");
    assert.equal(approvedRead.status, 200);
    assert.equal(((await approvedRead.json()) as { lines: Line[] }).lines.find(line => line.employeeId === 10)?.advanceAmount, 200);
    await t.test("approved repricing preserves installments and receivable evidence and includes new worked staff", async () => {
      await query(`UPDATE payroll_advance_approvals SET lines=(
        SELECT jsonb_agg(CASE WHEN (line->>'employeeId')::int=10 THEN line ||
          '{"paid":false,"payments":[{"sequence":1,"amount":70,"date":"2024-01-12"},{"sequence":4,"amount":30,"date":"2024-01-15"}],
            "nextPaymentSequence":8,"receivableDeduction":20,"receivableId":777,
            "receivableJournalEntryId":888,"receivableDate":"2024-01-10"}'::jsonb ELSE line END)
        FROM jsonb_array_elements(lines) line) WHERE month='2024-01'`);
      await query(`INSERT INTO attendance (employee_id,date,clock_in,clock_out,hours,status) VALUES
        (10,'2024-01-09','08:00','16:00',8,'present'),(14,'2024-01-07','08:00','16:00',8,'present')`);
      const before = (await query("SELECT * FROM payroll_advance_approvals WHERE month='2024-01'")).rows[0];
      statements.length = 0;
      const response = await request("/payroll/pull-attendance", { month: "2024-01" });
      assert.equal(response.status, 200, await response.clone().text());
      const result = await response.json() as { payroll: { lines: Line[] }; advance: { lines: Line[] } };
      const repriced = result.advance.lines.find(line => line.employeeId === 10)!;
      assert.equal(repriced.advanceAmount, 300);
      assert.equal(repriced.paidAmount, 100);
      assert.equal(repriced.remainingBalance, 180);
      assert.equal(repriced.receivableDeduction, 20);
      assert.equal(repriced.receivableJournalEntryId, 888);
      assert.deepEqual(repriced.payments, before.lines.find((line: Line) => line.employeeId === 10).payments);
      assert.equal(result.payroll.lines.find(line => line.employeeId === 10)?.advanceAmount, 120);
      assert.equal(result.payroll.lines.find(line => line.employeeId === 10)?.paidAmount, 25);
      assert.equal(result.advance.lines.find(line => line.employeeId === 14)?.advanceAmount, 100);
      const after = (await query("SELECT * FROM payroll_advance_approvals WHERE month='2024-01'")).rows[0];
      assert.deepEqual(after.approved_at, before.approved_at);
      assert.deepEqual(after.approval_date, before.approval_date);
      assert.equal(statements.some(s => /\b(insert into|update|delete from)\s+"?(cash_transactions|bank_transactions|journal_entries|journal_lines|journal_receivables|journal_payables)"?/i.test(s)), false);
      const saved = await request("/payroll-advance?month=2024-01");
      assert.equal(saved.status, 200);
      assert.deepEqual((await saved.json() as { lines: Line[] }).lines, result.advance.lines);
    });
    await t.test("single refresh retains an overpaid zero-attendance employee and does not touch other approvals", async () => {
      const before = (await query("SELECT lines FROM payroll_advance_approvals WHERE month='2024-01'")).rows[0].lines as Line[];
      await query("DELETE FROM attendance WHERE employee_id=10 AND date BETWEEN '2024-01-01' AND '2024-01-31'");
      const response = await request("/payroll/2024-01/employees/10/refresh", {});
      assert.equal(response.status, 200, await response.clone().text());
      const result = await response.json() as { advance: { lines: Line[] } };
      const line = result.advance.lines.find(l => l.employeeId === 10)!;
      assert.equal(line.advanceAmount, 0);
      assert.equal(line.paidAmount, 100);
      assert.equal(line.remainingBalance, -120);
      assert.equal(line.receivableDeduction, 20);
      assert.deepEqual(line.payments, before.find(l => l.employeeId === 10)!.payments);
      const after = (await query("SELECT lines FROM payroll_advance_approvals WHERE month='2024-01'")).rows[0].lines as Line[];
      assert.deepEqual(after.filter(l => l.employeeId !== 10), before.filter(l => l.employeeId !== 10));
      const reopened = await request("/payroll-advance?month=2024-01");
      assert.equal(reopened.status, 200);
      assert.equal((await reopened.json() as { lines: Line[] }).lines.find(l => l.employeeId === 10)?.remainingBalance, -120);
    });
    await t.test("a snapshot failure rolls back approval repricing and financial balances together", async () => {
      await query("INSERT INTO attendance (employee_id,date,clock_in,clock_out,hours,status) VALUES (10,'2024-01-05','08:00','16:00',8,'present')");
      const state = async () => ({
        approvals: (await query("SELECT * FROM payroll_advance_approvals ORDER BY month")).rows,
        balances: (await query("SELECT * FROM payroll_month_balances ORDER BY month")).rows,
        snapshots: (await query("SELECT * FROM payroll_attendance_snapshots ORDER BY month")).rows,
      });
      const before = await state();
      await query(`CREATE FUNCTION ${schema}.fail_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'isolated snapshot failure'; END $$`);
      await query(`CREATE TRIGGER fail_snapshot BEFORE INSERT OR UPDATE ON payroll_attendance_snapshots
        FOR EACH ROW EXECUTE FUNCTION ${schema}.fail_snapshot()`);
      assert.equal((await request("/payroll/pull-attendance", { month: "2024-01" })).status, 500);
      assert.deepEqual(await state(), before);
      await query("DROP TRIGGER fail_snapshot ON payroll_attendance_snapshots");
    });
    await t.test("closed months reject full and individual repricing and keep their frozen values", async () => {
      const pull = await request("/payroll/pull-attendance", { month: "2024-01" });
      assert.equal(pull.status, 200, await pull.clone().text());
      const saved = await pull.json() as { payroll: object; advance: object };
      await query("INSERT INTO payroll_month_closures (month,payroll,advance,closed_by) VALUES ('2024-01',$1,$2,1)",
        [JSON.stringify(saved.payroll), JSON.stringify(saved.advance)]);
      const before = (await query("SELECT * FROM payroll_advance_approvals")).rows;
      assert.equal((await request("/payroll/pull-attendance", { month: "2024-01" })).status, 409);
      assert.equal((await request("/payroll/2024-01/employees/10/refresh", {})).status, 409);
      assert.deepEqual((await query("SELECT * FROM payroll_advance_approvals")).rows, before);
      const reopened = await request("/payroll-advance?month=2024-01");
      assert.equal(reopened.status, 200);
      assert.deepEqual(await reopened.json(), saved.advance);
    });
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    t.mock.restoreAll();
    await query("RESET search_path");
    await query(`DROP SCHEMA ${schema} CASCADE`);
    assert.equal((await query("SELECT 1 FROM pg_namespace WHERE nspname=$1", [schema])).rowCount, 0, "fixture schema must be removed");
    client.release();
  }
});
