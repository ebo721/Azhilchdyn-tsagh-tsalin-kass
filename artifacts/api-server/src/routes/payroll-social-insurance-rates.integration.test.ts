import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { eq, inArray } from "drizzle-orm";
import {
  db,
  employeesTable,
  payrollMonthBalancesTable,
  payrollMonthClosuresTable,
  payrollSocialInsuranceRatesTable,
  usersTable,
} from "@workspace/db";
import app from "../app";
import { createStaffSession, hrCookie } from "../lib/hr-session";
import { calculatePayrollMonth, getPayrollSchedule } from "../lib/payroll-calc-helpers";
import { socialInsuranceRateForPeriod } from "../lib/payroll-social-insurance-rates";

describe("payroll social insurance rate settings", () => {
  let server: Server;
  let baseUrl: string;
  let adminCookie: string;
  let nonAdminCookie: string;
  let adminId: number;
  const createdRateIds: number[] = [];
  const testOpenMonth = "2098-05";
  const testClosedMonth = "2098-04";

  before(async () => {
    process.env.SESSION_SECRET = "payroll-ndsh-rate-test";
    const [admin] = await db.select().from(usersTable).where(eq(usersTable.role, "admin")).limit(1);
    const [accountant] = await db.select().from(usersTable).where(eq(usersTable.role, "accountant")).limit(1);
    assert.ok(admin && accountant);
    adminId = admin.id;
    adminCookie = `${hrCookie.name}=${createStaffSession(admin)}`;
    nonAdminCookie = `${hrCookie.name}=${createStaffSession(accountant)}`;
    server = app.listen(0);
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    if (createdRateIds.length) {
      await db.delete(payrollSocialInsuranceRatesTable)
        .where(inArray(payrollSocialInsuranceRatesTable.id, createdRateIds));
    }
    await db.delete(payrollMonthClosuresTable)
      .where(inArray(payrollMonthClosuresTable.month, [testClosedMonth, testOpenMonth]));
    await db.delete(payrollMonthBalancesTable)
      .where(inArray(payrollMonthBalancesTable.month, [testClosedMonth, testOpenMonth]));
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  async function api(path: string, cookie: string, init?: RequestInit) {
    const res = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        Cookie: cookie,
        ...(init?.headers ?? {}),
      },
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }

  it("saves effective-dated rates, resolves by periodEnd, flags open months, and reports closed months", async () => {
    await db.insert(payrollMonthBalancesTable).values([
      {
        month: testClosedMonth,
        periodStart: "2098-04-01",
        periodEnd: "2098-04-30",
        lines: [],
        dirty: false,
        dirtyEmployeeIds: [],
        earningsDirtyEmployeeIds: [],
      },
      {
        month: testOpenMonth,
        periodStart: "2098-05-01",
        periodEnd: "2098-05-31",
        lines: [],
        dirty: false,
        dirtyEmployeeIds: [],
        earningsDirtyEmployeeIds: [],
      },
    ]).onConflictDoNothing();
    await db.insert(payrollMonthClosuresTable).values({
      month: testClosedMonth,
      payroll: { periodStart: "2098-04-01", periodEnd: "2098-04-30", lines: [] },
      advance: { lines: [] },
      closedBy: adminId,
    }).onConflictDoNothing();

    const save1 = await api("/api/payroll/social-insurance-rates", adminCookie, {
      method: "POST",
      body: JSON.stringify({ effectiveDate: "2098-04-01", rate: 0.125 }),
    });
    assert.equal(save1.status, 200, JSON.stringify(save1.body));
    createdRateIds.push(save1.body.item.id);
    assert.equal(save1.body.item.rate, 0.125);
    assert.ok(save1.body.affectedOpenMonths.includes(testOpenMonth));
    assert.ok(save1.body.affectedClosedMonths.includes(testClosedMonth));

    const [openBalance] = await db.select().from(payrollMonthBalancesTable)
      .where(eq(payrollMonthBalancesTable.month, testOpenMonth));
    assert.equal(openBalance.dirty, true);
    const [closedBalance] = await db.select().from(payrollMonthBalancesTable)
      .where(eq(payrollMonthBalancesTable.month, testClosedMonth));
    assert.equal(closedBalance.dirty, false);

    const save2 = await api("/api/payroll/social-insurance-rates", adminCookie, {
      method: "POST",
      body: JSON.stringify({ effectiveDate: "2098-06-01", rate: 0.145 }),
    });
    assert.equal(save2.status, 200, JSON.stringify(save2.body));
    createdRateIds.push(save2.body.item.id);

    assert.equal(await socialInsuranceRateForPeriod("2098-04-30"), 0.125);
    assert.equal(await socialInsuranceRateForPeriod("2098-05-31"), 0.125);
    assert.equal(await socialInsuranceRateForPeriod("2098-06-30"), 0.145);

    const listRes = await api("/api/payroll/social-insurance-rates", adminCookie);
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.defaultRate, 0.115);
    assert.ok(listRes.body.items.some((i: { id: number }) => i.id === save1.body.item.id));

    const delRes = await api(`/api/payroll/social-insurance-rates/${save2.body.item.id}`, adminCookie, { method: "DELETE" });
    assert.equal(delRes.status, 200);
    assert.equal(await socialInsuranceRateForPeriod("2098-06-30"), 0.125);
  });

  it("applies configured rate in calculatePayrollMonth without altering exempt employees or other logic", async () => {
    const employee = {
      id: 1,
      name: "Тест ажилтан",
      role: "Оффис",
      employeeType: "office",
      salaryType: "monthly",
      baseSalary: 2_000_000,
      socialInsuranceSalary: 1_000_000,
      socialInsuranceMode: "fixed",
      monthlyExpectedWorkDays: 22,
      fullSalaryRegardlessAttendance: true,
      payrollTaxExempt: false,
      status: "active",
      joinedAt: "2026-01-01",
      inactiveAt: null,
      bankAccountNumber: "",
      socialInsuranceProfile: null,
      createdAt: new Date(),
    } as unknown as typeof employeesTable.$inferSelect;
    const exemptEmployee = { ...employee, id: 2, name: "Чөлөөлөгдсөн", payrollTaxExempt: true, socialInsuranceSalary: 1_000_000 };
    const salaryHistory = [
      {
        id: 1, employeeId: 1, effectiveFrom: "2026-01-01", employeeType: "office", salaryType: "monthly",
        baseSalary: 2_000_000, socialInsuranceSalary: 1_000_000, socialInsuranceMode: "fixed",
        monthlyExpectedWorkDays: 22, fullSalaryRegardlessAttendance: true, payrollTaxExempt: false, payFrequency: "twice_monthly", createdAt: new Date(),
      },
      {
        id: 2, employeeId: 2, effectiveFrom: "2026-01-01", employeeType: "office", salaryType: "monthly",
        baseSalary: 2_000_000, socialInsuranceSalary: 1_000_000, socialInsuranceMode: "fixed",
        monthlyExpectedWorkDays: 22, fullSalaryRegardlessAttendance: true, payrollTaxExempt: true, payFrequency: "twice_monthly", createdAt: new Date(),
      },
    ];
    const schedule = await getPayrollSchedule("2026-10");

    for (const rate of [0.115, 0.125, 0.135, 0.145]) {
      const summary = calculatePayrollMonth("2026-10", {
        allEmployees: [employee, exemptEmployee],
        salaryHistory,
        records: [],
        allAdjustments: [],
        allAdvanceApprovals: [],
        holidays: [],
        socialInsuranceRate: rate,
      }, schedule);
      const taxed = summary.lines.find((l) => l.employeeId === 1)!;
      const exempt = summary.lines.find((l) => l.employeeId === 2)!;
      assert.equal(taxed.socialInsurance, Math.round(1_000_000 * rate * 100) / 100);
      assert.equal(taxed.taxableIncome, Math.round((1_000_000 - taxed.socialInsurance) * 100) / 100);
      assert.equal(taxed.incomeTax, Math.max(0, Math.round(taxed.taxableIncome * 0.1 * 100) / 100 - 18_000));
      assert.equal(exempt.socialInsurance, 0);
      assert.equal(exempt.incomeTax, 0);
    }
  });

  it("rejects non-admin mutations (403) and disallowed rates (400)", async () => {
    const forbidden = await api("/api/payroll/social-insurance-rates", nonAdminCookie, {
      method: "POST",
      body: JSON.stringify({ effectiveDate: "2098-07-01", rate: 0.135 }),
    });
    assert.equal(forbidden.status, 403);

    const badRate = await api("/api/payroll/social-insurance-rates", adminCookie, {
      method: "POST",
      body: JSON.stringify({ effectiveDate: "2098-07-01", rate: 0.15 }),
    });
    assert.equal(badRate.status, 400);
  });
});
