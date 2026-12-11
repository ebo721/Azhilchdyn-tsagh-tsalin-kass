import { Router, type IRouter } from "express";
import { desc, eq, sql } from "drizzle-orm";
import { db, payrollSocialInsuranceRatesTable } from "@workspace/db";
import {
  DeletePayrollSocialInsuranceRateParams,
  DeletePayrollSocialInsuranceRateResponse,
  ListPayrollSocialInsuranceRatesResponse,
  SavePayrollSocialInsuranceRateBody,
  SavePayrollSocialInsuranceRateResponse,
} from "@workspace/api-zod";
import { isValidCalendarDate } from "../lib/date-utils.js";
import { getStaffSession } from "../lib/hr-session.js";
import {
  ALLOWED_SOCIAL_INSURANCE_RATES,
  DEFAULT_SOCIAL_INSURANCE_RATE,
  isAllowedSocialInsuranceRate,
  markPayrollMonthsAffectedByRateChange,
} from "../lib/payroll-social-insurance-rates.js";

const router: IRouter = Router();

const formatRate = (row: typeof payrollSocialInsuranceRatesTable.$inferSelect) => ({
  id: row.id,
  effectiveDate: String(row.effectiveDate),
  rate: Number(row.rate),
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

router.get("/payroll/social-insurance-rates", async (_req, res, next) => {
  try {
    const rows = await db.select().from(payrollSocialInsuranceRatesTable)
      .orderBy(desc(payrollSocialInsuranceRatesTable.effectiveDate), desc(payrollSocialInsuranceRatesTable.id));
    res.json(ListPayrollSocialInsuranceRatesResponse.parse({
      defaultRate: DEFAULT_SOCIAL_INSURANCE_RATE,
      allowedRates: [...ALLOWED_SOCIAL_INSURANCE_RATES],
      items: rows.map(formatRate),
    }));
  } catch (error) {
    next(error);
  }
});

router.post("/payroll/social-insurance-rates", async (req, res, next) => {
  try {
    const parsed = SavePayrollSocialInsuranceRateBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Эхлэх огноо болон НДШ-ийн хувийг зөв сонгоно уу" });
      return;
    }
    const { effectiveDate, rate } = parsed.data;
    if (!isValidCalendarDate(effectiveDate)) {
      res.status(400).json({ error: "Хуанлийн огноо буруу байна" });
      return;
    }
    if (!isAllowedSocialInsuranceRate(rate)) {
      res.status(400).json({ error: "Зөвшөөрөгдсөн НДШ-ийн хувь (11.5%, 12.5%, 13.5%, 14.5%) сонгоно уу" });
      return;
    }
    const session = await getStaffSession(req);
    if (!session || session.role !== "admin") {
      res.status(403).json({ error: "Цалингийн тохируулгыг зөвхөн админ өөрчилнө" });
      return;
    }
    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(20260919)`);
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('payroll-month-balances'))`);
      const now = new Date();
      const [saved] = await tx.insert(payrollSocialInsuranceRatesTable).values({
        effectiveDate,
        rate,
        createdBy: session.id,
        createdAt: now,
        updatedAt: now,
      }).onConflictDoUpdate({
        target: payrollSocialInsuranceRatesTable.effectiveDate,
        set: { rate, updatedAt: now },
      }).returning();
      const affected = await markPayrollMonthsAffectedByRateChange(tx, effectiveDate);
      return { item: formatRate(saved), ...affected };
    });
    res.json(SavePayrollSocialInsuranceRateResponse.parse(result));
  } catch (error) {
    next(error);
  }
});

router.delete("/payroll/social-insurance-rates/:id", async (req, res, next) => {
  try {
    const { id } = DeletePayrollSocialInsuranceRateParams.parse(req.params);
    const session = await getStaffSession(req);
    if (!session || session.role !== "admin") {
      res.status(403).json({ error: "Цалингийн тохируулгыг зөвхөн админ өөрчилнө" });
      return;
    }
    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(20260919)`);
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('payroll-month-balances'))`);
      const [deleted] = await tx.delete(payrollSocialInsuranceRatesTable)
        .where(eq(payrollSocialInsuranceRatesTable.id, id))
        .returning();
      if (!deleted) return null;
      return markPayrollMonthsAffectedByRateChange(tx, String(deleted.effectiveDate));
    });
    if (!result) {
      res.status(404).json({ error: "НДШ-ийн тохиргоо олдсонгүй" });
      return;
    }
    res.json(DeletePayrollSocialInsuranceRateResponse.parse(result));
  } catch (error) {
    next(error);
  }
});

export default router;
