import { pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";

/** Connectivity probe row; safe to trim in production later. */
export const dbHealthChecks = pgTable("db_health_checks", {
  id: serial("id").primaryKey(),
  source: text("source").notNull(),
  checkedAt: timestamp("checked_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});
