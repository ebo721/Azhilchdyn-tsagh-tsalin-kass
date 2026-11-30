import { pgTable, text, integer, timestamp, uuid, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";

// Keep identity snapshots without a users FK so deletion does not erase audit history.
export const loginSessionsTable = pgTable("login_sessions", {
  id: uuid("id").primaryKey(),
  userId: integer("user_id").notNull(),
  username: text("username").notNull(),
  role: text("role").notNull(),
  tokenVersion: integer("token_version").notNull(),
  ip: text("ip"),
  device: text("device").notNull(),
  browser: text("browser").notNull(),
  country: text("country"),
  city: text("city"),
  loggedInAt: timestamp("logged_in_at", { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  endedAt: timestamp("ended_at", { withTimezone: true }),
}, (table) => [
  index("login_sessions_time_idx").on(table.loggedInAt),
  index("login_sessions_user_idx").on(table.userId),
]);
export const insertLoginSessionSchema = createInsertSchema(loginSessionsTable);
export type LoginSession = typeof loginSessionsTable.$inferSelect;
