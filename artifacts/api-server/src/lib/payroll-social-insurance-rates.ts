import { desc, lte, sql } from "drizzle-orm";
import { db, payrollMonthBalancesTable, payrollMonthClosuresTable, payrollSocialInsuranceRatesTable } from "@workspace/db";
import type { Tx } from "./route-shared.js";

export const DEFAULT_SOCIAL_INSURANCE_RATE = 0.115;
export const ALLOWED_SOCIAL_INSURANCE_RATES = [0.115, 0.125, 0.135, 0.145] as const;

export function isAllowedSocialInsuranceRate(rate: number): boolean {
  return ALLOWED_SOCIAL_INSURANCE_RATES.some((allowed) => Math.abs(allowed - rate) < 1e-6);
}

/** Resolve the employee social insurance rate effective for a payroll period. */
export async function socialInsuranceRateForPeriod(
  periodEnd: string,
  connection: typeof db | Tx = db,
): Promise<number> {
  const [row] = await connection
    .select({ rate: payrollSocialInsuranceRatesTable.rate })
    .from(payrollSocialInsuranceRatesTable)
    .where(lte(payrollSocialInsuranceRatesTable.effectiveDate, periodEnd))
    .orderBy(desc(payrollSocialInsuranceRatesTable.effectiveDate))
    .limit(1);
  return row ? Number(row.rate) : DEFAULT_SOCIAL_INSURANCE_RATE;
}

/** Flag open payroll months whose period reaches effectiveDate so employee/month refresh recalculates with the new rate. */
export async function markPayrollMonthsAffectedByRateChange(tx: Tx, effectiveDate: string) {
  const openRows = await tx.execute<{ month: string }>(sql`
    UPDATE ${payrollMonthBalancesTable} b SET dirty = true,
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
    WHERE NOT EXISTS (SELECT 1 FROM ${payrollMonthClosuresTable} c WHERE c.month = b.month)
      AND b.period_end >= ${effectiveDate}::date
    RETURNING b.month
  `);
  const closures = await tx.select({
    month: payrollMonthClosuresTable.month,
    periodEnd: sql<string | null>`${payrollMonthClosuresTable.payroll}->>'periodEnd'`,
  }).from(payrollMonthClosuresTable);

  const affectedOpenMonths = openRows.rows.map((r) => r.month).sort();
  const affectedClosedMonths = closures
    .filter((row) => String(row.periodEnd ?? `${row.month}-31`) >= effectiveDate)
    .map((row) => row.month)
    .sort();
  return { affectedOpenMonths, affectedClosedMonths };
}
