import { cache } from "react";
import { and, eq, gte, isNotNull, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/db";
import { emails, leads, users } from "@/db/schema";
import { points, rank } from "@/lib/game";

const DAY = 86_400_000;

/** What the live celebrations need from the server, beyond the game state the layout already has. */
export type LiveState = {
  /** Your place over the last 7 days (the same window as Home's race), or null with no points yet. */
  position: number | null;
  /** The Monday that started this week ("2026-11-23"): the medal is shown once per week. */
  weekKey: string;
  /** Your place last Monday-to-Sunday week when it was 1 to 3, otherwise null. */
  lastWeekPlace: 1 | 2 | 3 | null;
  /** When your emails were first opened, last 2 days (for today's goals). */
  openTimes: string[];
  /** When you took a lead, last 2 days (for today's goals). */
  leadTimes: string[];
};

const dayText = (d: Date) => d.toISOString().slice(0, 10);

/**
 * The race place, last week's medal and today's open and lead times, in three small reads that run together.
 * Wrapped in cache() so a page that asks again in the same request shares the result. No writes.
 */
export const getLiveState = cache(async (userId: string): Promise<LiveState> => {
  const db = await getDb();
  const now = new Date();
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const weekStart = new Date(midnight - 6 * DAY);
  const monday = new Date(midnight - ((now.getUTCDay() + 6) % 7) * DAY);
  const lastMonday = new Date(monday.getTime() - 7 * DAY);

  const at = (d: Date) => sql`${d.toISOString()}::timestamptz`;
  const inWeek: SQL = sql`${emails.sentAt} >= ${at(weekStart)}`;
  const inLast: SQL = sql`${emails.sentAt} >= ${at(lastMonday)} and ${emails.sentAt} < ${at(monday)}`;
  const opened: SQL = sql`${emails.status} in ('opened', 'clicked')`;
  const n = (where: SQL) => sql<number>`(count(${emails.id}) filter (where ${where}))::int`;

  const [rows, opens, held] = await Promise.all([
    db
      .select({
        id: users.id,
        name: users.name,
        sentW: n(inWeek),
        openedW: n(sql`${inWeek} and ${opened}`),
        clickedW: n(sql`${inWeek} and ${emails.status} = 'clicked'`),
        sentL: n(inLast),
        openedL: n(sql`${inLast} and ${opened}`),
        clickedL: n(sql`${inLast} and ${emails.status} = 'clicked'`),
      })
      .from(users)
      .leftJoin(emails, eq(emails.ownerId, users.id))
      .where(and(isNotNull(users.passwordHash), eq(users.active, true)))
      .groupBy(users.id)
      .limit(200),
    db
      .select({ t: emails.firstOpenAt })
      .from(emails)
      .where(and(eq(emails.ownerId, userId), isNotNull(emails.firstOpenAt), gte(emails.firstOpenAt, new Date(Date.now() - 2 * DAY))))
      .limit(500),
    db
      .select({ t: leads.heldAt })
      .from(leads)
      .where(and(eq(leads.heldBy, userId), isNotNull(leads.heldAt), gte(leads.heldAt, new Date(Date.now() - 2 * DAY))))
      .limit(500),
  ]);

  const place = (pick: "W" | "L") => {
    const ranked = rank(
      rows.map((r) => ({
        id: r.id,
        name: r.name,
        points: points({ sent: Number(r[`sent${pick}`]), opened: Number(r[`opened${pick}`]), clicked: Number(r[`clicked${pick}`]) }),
      })),
    );
    const mine = ranked.find((r) => r.id === userId);
    return mine && mine.points > 0 ? mine.position : null;
  };
  const last = place("L");
  return {
    position: place("W"),
    weekKey: dayText(monday),
    lastWeekPlace: last !== null && last <= 3 ? (last as 1 | 2 | 3) : null,
    openTimes: opens.map((r) => r.t!.toISOString()),
    leadTimes: held.map((r) => r.t!.toISOString()),
  };
});
