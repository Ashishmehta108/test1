/* Gathers everyone's due follow-ups and posts one message (server only). Used by the daily job and the Team page button. */
import { and, asc, eq, isNotNull } from "drizzle-orm";
import type { Db } from "@/db";
import { users } from "@/db/schema";
import { loadDue } from "@/lib/follow-ups";
import { appUrl, buildMorningMessage, postToSlack, type PersonDue } from "@/lib/slack";

export type MorningResult = { posted: boolean; people: number; items: number; error?: string };

export async function sendMorningList(db: Db, now: Date = new Date()): Promise<MorningResult> {
  const team = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(and(eq(users.active, true), isNotNull(users.passwordHash)))
    .orderBy(asc(users.createdAt));

  const groups: PersonDue[] = [];
  for (const u of team) {
    const items = await loadDue(db, u.id, now);
    if (items.length > 0) groups.push({ name: u.name, items });
  }
  const items = groups.reduce((n, g) => n + g.items.length, 0);
  if (groups.length === 0) return { posted: false, people: 0, items: 0 };

  const msg = buildMorningMessage(groups, appUrl(), now);
  const res = await postToSlack(msg.blocks, msg.text);
  return { posted: res.ok, people: groups.length, items, error: res.ok ? undefined : res.error };
}
