/*
 * Follow-up reminders, read from the database (server only).
 * Nothing runs in the background: whether a reminder is "due" is worked out each time a page loads.
 *
 * A reminder is due when: it has a date that has come, it hasn't been marked done, the email was sent,
 * and, for the "only if it hasn't been opened" rule, nobody has opened the email.
 */
import { and, asc, eq, gte, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Db } from "@/db";
import { emails } from "@/db/schema";
import type { DueItem } from "@/lib/follow-up-time";

export const DUE_LIST_LIMIT = 50;

/** Emails of this person whose reminder is due right now. */
export function dueNow(ownerId: string, now: Date = new Date()) {
  return and(
    eq(emails.ownerId, ownerId),
    isNotNull(emails.followUpAt),
    isNull(emails.followUpDoneAt),
    isNotNull(emails.sentAt),
    lte(emails.followUpAt, now),
    // "If not opened" reminders drop off the moment the email is opened.
    or(eq(emails.followUpIf, "always"), isNull(emails.followUpIf), eq(emails.openCount, 0)),
  )!;
}

/** This person's due reminders, the longest overdue first. */
export async function loadDue(db: Db, ownerId: string, now: Date = new Date(), limit = DUE_LIST_LIMIT): Promise<DueItem[]> {
  const rows = await db
    .select({ id: emails.id, email: emails.recipientEmail, name: emails.recipientName, subject: emails.label, dueAt: emails.followUpAt, step: emails.step })
    .from(emails)
    .where(dueNow(ownerId, now))
    .orderBy(asc(emails.followUpAt))
    .limit(limit);
  return rows.map((r) => ({ ...r, dueAt: r.dueAt!.toISOString() }));
}

/**
 * When this person wrote follow-ups (in the last 2 days) for a reminder that had already come due.
 * The browser keeps the ones from its own "today". Used for the "Follow up on time" goal.
 */
export async function loadOnTimeFollowUps(db: Db, ownerId: string, now: Date = new Date()): Promise<string[]> {
  const since = new Date(now.getTime() - 2 * 86_400_000);
  const parent = alias(emails, "parent");
  const rows = await db
    .select({ t: emails.createdAt })
    .from(emails)
    // The email just before this one in the chain: the first email of the chain, or the one with the step before.
    .innerJoin(parent, and(or(eq(parent.id, emails.threadId), eq(parent.threadId, emails.threadId)), eq(parent.step, sql`${emails.step} - 1`)))
    .where(and(eq(emails.ownerId, ownerId), gte(emails.step, 2), gte(emails.createdAt, since), isNotNull(parent.followUpAt), lte(parent.followUpAt, emails.createdAt)))
    .limit(200);
  return rows.map((r) => r.t.toISOString());
}
