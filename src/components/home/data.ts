import { and, eq, gte, isNotNull } from "drizzle-orm";
import { getDb } from "@/db";
import { emails, leads, users, type Status } from "@/db/schema";
import type { WeekRow } from "@/lib/goals";

const DAY = 86_400_000;

/**
 * Everything the Home page's week chart, race card and today's goals need, in one round of reads:
 * every active person's emails from the last 8 days (a day of slack for time zones), plus your own opens
 * and held leads from the last 2 days. The browser then picks out "today" in your own time zone.
 */
export async function loadHomeWeek(meId: string) {
  const db = await getDb();
  const weekAgo = new Date(Date.now() - 8 * DAY);
  const twoDays = new Date(Date.now() - 2 * DAY);
  const [week, opens, held] = await Promise.all([
    db
      .select({ owner: emails.ownerId, name: users.name, t: emails.sentAt, status: emails.status })
      .from(emails)
      .innerJoin(users, eq(users.id, emails.ownerId))
      .where(and(isNotNull(emails.sentAt), gte(emails.sentAt, weekAgo), isNotNull(users.passwordHash), eq(users.active, true)))
      .limit(5000),
    db
      .select({ t: emails.firstOpenAt })
      .from(emails)
      .where(and(eq(emails.ownerId, meId), isNotNull(emails.firstOpenAt), gte(emails.firstOpenAt, twoDays)))
      .limit(500),
    db
      .select({ t: leads.heldAt })
      .from(leads)
      .where(and(eq(leads.heldBy, meId), isNotNull(leads.heldAt), gte(leads.heldAt, twoDays)))
      .limit(500),
  ]);
  const rows: WeekRow[] = week.map((r) => ({ owner: r.owner, name: r.name, t: r.t!.toISOString(), status: r.status as Status }));
  return {
    rows,
    openTimes: opens.map((r) => r.t!.toISOString()),
    leadTimes: held.map((r) => r.t!.toISOString()),
  };
}
