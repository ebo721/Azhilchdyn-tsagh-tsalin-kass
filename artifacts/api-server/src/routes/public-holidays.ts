import { randomUUID } from "node:crypto";
import { Router } from "express";
import { sql } from "drizzle-orm";
import { db, publicHolidaysTable, payrollMonthClosuresTable } from "@workspace/db";
import {
  ListPublicHolidaysQueryParams, ListPublicHolidaysResponse,
  CreatePublicHolidayBody, UpdatePublicHolidayParams,
} from "@workspace/api-zod";
import { getStaffRole } from "../lib/hr-session.js";
import { isValidCalendarDate } from "../lib/date-utils.js";
import { resolveHolidays, type Holiday } from "../lib/public-holidays.js";

const router = Router();
router.get("/public-holidays", async (req, res, next) => {
  const parsed = ListPublicHolidaysQueryParams.safeParse(req.query);
  if (!parsed.success) { res.status(400).json({ error: "Жил 2000–2100 хооронд байна." }); return; }
  try {
    const overrides = await db.select().from(publicHolidaysTable);
    res.json(ListPublicHolidaysResponse.parse(resolveHolidays(parsed.data.year, overrides)));
  } catch (error) { next(error); }
});

for (const method of ["post", "put"] as const) {
  router[method](method === "post" ? "/public-holidays" : "/public-holidays/:id", async (req, res, next) => {
    if (await getStaffRole(req) !== "admin") {
      res.status(403).json({ error: "Амралтын өдрийн тохиргоог зөвхөн админ өөрчилнө." }); return;
    }
    const parsed = CreatePublicHolidayBody.safeParse(req.body);
    const params = method === "put" ? UpdatePublicHolidayParams.safeParse(req.params) : undefined;
    if (!parsed.success || (params && !params.success) || !isValidCalendarDate(parsed.success ? parsed.data.date : "")
      || (parsed.success && (!parsed.data.name.trim() || Number(parsed.data.date.slice(0, 4)) < 2000 || Number(parsed.data.date.slice(0, 4)) > 2100))) {
      res.status(400).json({ error: "Нэр, бодит огноо болон амрах бүлгүүдийг зөв оруулна уу." }); return;
    }
    const input = { ...parsed.data, name: parsed.data.name.trim() };
    const year = Number(input.date.slice(0, 4));
    const id = params?.success ? params.data.id : `custom-${randomUUID()}`;
    try {
      const result = await db.transaction(async tx => {
        // Same source/balance lock order as attendance pulls and month closure.
        await tx.execute(sql`SELECT pg_advisory_xact_lock(20260919)`);
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('payroll-month-balances'))`);
        const before = await tx.select().from(publicHolidaysTable);
        const old = before.find(row => row.id === id);
        const previous = resolveHolidays(year, before).find(row => row.id === id);
        if (method === "put" && !previous) throw Object.assign(new Error("Амралтын өдөр олдсонгүй. Огноог ижил жил дотор өөрчилнө үү."), { status: 404 });
        if (old && old.date.slice(0, 4) !== String(year)) throw Object.assign(new Error("Огноог ижил жил дотор өөрчилнө үү."), { status: 400 });
        const replacement = { id, ...input, updatedAt: new Date() };
        const after = [...before.filter(row => row.id !== id), replacement];
        // A saved policy is inherited by later years. Check every affected year,
        // not only the edited date, before changing closed-period configuration.
        const changedDates = new Set<string>();
        for (let y = year; y <= (id.startsWith("custom-") ? year : 2100); y++) {
          const a = resolveHolidays(y, before).find(row => row.id === (id.startsWith("custom-") ? id : `${y}-${id.slice(5)}`));
          const b = resolveHolidays(y, after).find(row => row.id === (id.startsWith("custom-") ? id : `${y}-${id.slice(5)}`));
          const signature = (h?: Holiday) => h ? JSON.stringify([h.date, h.enabled, h.officeRest, h.shiftRest, h.fiveTwoRest]) : "";
          if (signature(a) !== signature(b)) {
            if (a) changedDates.add(a.date);
            if (b) changedDates.add(b.date);
          }
        }
        const closures = await tx.select({
          month: payrollMonthClosuresTable.month,
          periodStart: sql<string | null>`${payrollMonthClosuresTable.payroll}->>'periodStart'`,
          periodEnd: sql<string | null>`${payrollMonthClosuresTable.payroll}->>'periodEnd'`,
        }).from(payrollMonthClosuresTable);
        if (closures.some(row => {
          const start = String(row.periodStart ?? `${row.month}-01`);
          const end = String(row.periodEnd ?? `${row.month}-31`);
          return [...changedDates].some(date => date >= start && date <= end);
        })) throw Object.assign(new Error("Энэ өөрчлөлт хаасан цалингийн сард нөлөөлнө. Админ эхлээд тухайн сарыг дахин нээнэ үү."), { status: 409 });
        await tx.insert(publicHolidaysTable).values(replacement)
          .onConflictDoUpdate({ target: publicHolidaysTable.id, set: { ...input, updatedAt: replacement.updatedAt } });
        if (changedDates.size) {
          const dates = sql.join([...changedDates].map(date => sql`${date}::date`), sql`,`);
          // Flag only; never overwrite saved earnings, advances or paid amounts.
          await tx.execute(sql`
            UPDATE payroll_month_balances b SET dirty = true,
              dirty_employee_ids = (SELECT COALESCE(jsonb_agg(ids.id ORDER BY ids.id), '[]'::jsonb) FROM (
                SELECT value::integer AS id FROM jsonb_array_elements_text(b.dirty_employee_ids)
                UNION SELECT e.id FROM employees e WHERE e.joined_at <= b.period_end
                  AND (e.inactive_at IS NULL OR e.inactive_at >= b.period_start)
              ) ids),
              earnings_dirty_employee_ids = (SELECT COALESCE(jsonb_agg(ids.id ORDER BY ids.id), '[]'::jsonb) FROM (
                SELECT value::integer AS id FROM jsonb_array_elements_text(b.earnings_dirty_employee_ids)
                UNION SELECT e.id FROM employees e WHERE e.joined_at <= b.period_end
                  AND (e.inactive_at IS NULL OR e.inactive_at >= b.period_start)
              ) ids),
              updated_at = now()
            WHERE NOT EXISTS (SELECT 1 FROM payroll_month_closures c WHERE c.month = b.month)
              AND EXISTS (SELECT 1 FROM unnest(ARRAY[${dates}]) d(day) WHERE d.day BETWEEN b.period_start AND b.period_end)
          `);
        }
        return resolveHolidays(year, after).find(row => row.id === id)!;
      });
      res.status(method === "post" ? 201 : 200).json(result);
    } catch (error) {
      if (error instanceof Error && "status" in error) {
        res.status(Number(error.status)).json({ error: error.message }); return;
      }
      next(error);
    }
  });
}
export default router;
