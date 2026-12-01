import { pgTable, text, date, boolean, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";

/** Store overrides only. Statutory and lunar dates are generated for each year. */
export const publicHolidaysTable = pgTable("public_holidays", {
  id: text("id").primaryKey(),
  date: date("date", { mode: "string" }).notNull(),
  name: text("name").notNull(),
  enabled: boolean("enabled").notNull().default(true),
  officeRest: boolean("office_rest").notNull().default(true),
  shiftRest: boolean("shift_rest").notNull().default(true),
  fiveTwoRest: boolean("five_two_rest").notNull().default(true),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
export const insertPublicHolidaySchema = createInsertSchema(publicHolidaysTable).omit({ updatedAt: true });
export type PublicHolidayOverride = typeof publicHolidaysTable.$inferSelect;
