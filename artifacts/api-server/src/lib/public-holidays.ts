/// <reference path="../types/date-tibetan.d.ts" />
import { CalendarMongolian } from "@hnw/date-tibetan";
import { lte } from "drizzle-orm";
import { db, publicHolidaysTable, type PublicHolidayOverride } from "@workspace/db";
import type { DbClient, SalaryHistoryRow } from "./route-shared.js";
import { PayrollConfigurationError } from "./shift-insurance.js";

export type Holiday = {
  id: string; date: string; name: string; enabled: boolean;
  officeRest: boolean; shiftRest: boolean; fiveTwoRest: boolean;
  source: "statutory" | "lunar" | "custom"; overridden: boolean;
};
const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: { year: number; month: number; day: number }) => `${d.year}-${pad(d.month)}-${pad(d.day)}`;
export const holidayOffset = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
export const isWeekday = (date: string) => {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day !== 0 && day !== 6;
};

/** Law on Public Holidays, article 4.1: https://legalinfo.mn/mn/detail/399.
 * Mongolian (not Chinese/Phugpa) lunar calculations, editable per civil year.
 * No invented Monday substitution or government workday-transfer decisions.
 */
export function automaticHolidays(year: number): Holiday[] {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new Error("Жил 2000–2100 хооронд байна.");
  const [cycle, lunarYear] = new CalendarMongolian().fromGregorian(year, 7, 1).get();
  const lunar = (month: number, day: number) =>
    iso(new CalendarMongolian(cycle, lunarYear, month, false, day, false).toGregorian());
  const rows: Holiday[] = [];
  const add = (key: string, date: string, name: string, source: Holiday["source"] = "statutory") =>
    rows.push({ id: `${year}-${key}`, date, name, source, enabled: true,
      officeRest: true, shiftRest: true, fiveTwoRest: true, overridden: false });
  add("new-year", `${year}-01-01`, "Шинэ жил");
  add("womens-day", `${year}-03-08`, "Олон улсын эмэгтэйчүүдийн өдөр");
  add("childrens-day", `${year}-06-01`, "Хүүхдийн баяр");
  for (let day = 10; day <= 15; day++) add(`naadam-${day}`, `${year}-07-${day}`, "Үндэсний их баяр наадам");
  add("republic-day", `${year}-11-26`, "Бүгд Найрамдах Улс тунхагласан өдөр");
  add("independence-day", `${year}-12-29`, "Үндэсний эрх чөлөө, тусгаар тогтнолоо сэргээсний баяр");
  const newYear = lunar(1, 1);
  for (let day = 0; day < 3; day++) add(`tsagaan-sar-${day + 1}`, holidayOffset(newYear, day), `Цагаан сар · шинийн ${day + 1}`, "lunar");
  add("buddha-day", lunar(4, 15), "Бурхан багшийн Их дүйчин өдөр", "lunar");
  add("chinggis-day", lunar(10, 1), "Их Эзэн Чингис хааны өдөр", "lunar");
  return rows.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

/** Group preferences carry forward; civil dates/names/enabled apply only to their saved year. */
export function resolveHolidays(year: number, overrides: PublicHolidayOverride[]): Holiday[] {
  const generated = automaticHolidays(year).map(holiday => {
    const exact = overrides.find(row => row.id === holiday.id);
    const key = holiday.id.slice(5);
    const inherited = overrides.filter(row => row.id.slice(5) === key
      && /^\d{4}-/.test(row.id) && Number(row.id.slice(0, 4)) <= year)
      .sort((a, b) => b.id.localeCompare(a.id))[0];
    const policy = inherited ? { officeRest: inherited.officeRest, shiftRest: inherited.shiftRest, fiveTwoRest: inherited.fiveTwoRest } : {};
    return { ...holiday, ...policy, ...(exact ? { date: exact.date, name: exact.name,
      enabled: exact.enabled, officeRest: exact.officeRest, shiftRest: exact.shiftRest,
      fiveTwoRest: exact.fiveTwoRest, overridden: true } : {}) };
  });
  const custom: Holiday[] = overrides.filter(row => row.id.startsWith("custom-") && row.date.startsWith(`${year}-`))
    .map(row => ({ ...row, source: "custom", overridden: true }));
  return [...generated, ...custom].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

export async function holidaysBetween(start: string, end: string, connection: DbClient = db): Promise<Holiday[]> {
  const overrides = await connection.select().from(publicHolidaysTable).where(lte(publicHolidaysTable.date, `${end.slice(0, 4)}-12-31`));
  const rows: Holiday[] = [];
  for (let year = Number(start.slice(0, 4)); year <= Number(end.slice(0, 4)); year++) {
    rows.push(...resolveHolidays(year, overrides).filter(row => row.date >= start && row.date <= end));
  }
  return rows;
}

export function isHolidayRest(holiday: Holiday, employeeType: string) {
  return holiday.enabled && (employeeType === "shift" ? holiday.shiftRest
    : employeeType === "five_two" ? holiday.fiveTwoRest : holiday.officeRest);
}

/** Enabled public holidays falling on Mon–Fri within [start, end], deduplicated by date. */
export function weekdayPublicHolidayDates(holidays: Holiday[], start: string, end: string): string[] {
  return [...new Set(
    holidays
      .filter(h => h.enabled && h.date >= start && h.date <= end && isWeekday(h.date))
      .map(h => h.date),
  )];
}

/** A holiday is paid once, only within employment/history and on an ordinary working day. */
export function paidHolidayDates(
  employee: { id: number; joinedAt: string; inactiveAt: string | null },
  history: SalaryHistoryRow[], holidays: Holiday[], start: string, end: string,
): string[] {
  const dated = history.filter(row => row.employeeId === employee.id)
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
  return [...new Set(holidays.filter(holiday => {
    if (holiday.date < start || holiday.date > end || holiday.date < employee.joinedAt
      || (employee.inactiveAt && holiday.date > employee.inactiveAt)) return false;
    const salary = dated.find(row => row.effectiveFrom <= holiday.date);
    if (!salary && holiday.enabled && (holiday.officeRest || holiday.shiftRest || holiday.fiveTwoRest)) {
      throw new PayrollConfigurationError(`${holiday.date}-нд ажилтны хүчинтэй цалингийн түүх алга. Цалинтай амралтыг бодохоос өмнө цалингийн түүхийг залруулна уу.`);
    }
    return salary && isHolidayRest(holiday, salary.employeeType)
      && ((salary.employeeType === "shift" && !salary.fullSalaryRegardlessAttendance) || isWeekday(holiday.date));
  }).map(row => row.date))];
}
