import { and, desc, eq, exists, inArray, isNotNull, isNull, lte, notExists, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Db } from "@/db";
import { at } from "@/db";
import { emails, leads, links, users } from "@/db/schema";
import { LEAD_HOLD_MS } from "@/lib/leads";

export type NewEmail = {
  id: string;
  token: string;
  me: string;
  /** A lead picked from the list. When empty, the typed address is matched to a lead instead. */
  leadId: string | null;
  recipient: string;
  label: string | null;
  notes: string | null;
  urls: string[];
  /** The person's own rule when automatic reminders are on (else null). It marks the email "remind me after it is sent"; markSent sets the date. */
  followUpIf?: "always" | "not_opened" | null;
};

/**
 * Saves a tracked email in ONE statement (the web database has no multi-step transactions):
 *  claimed    - the lead, now held by this person, only if nobody else holds or contacted it
 *  saved      - the email: from the claimed lead's address and name, or (only when the address is
 *               not in the lead list at all) from the typed address
 *  the links  - tied to the new email, so if neither email was saved the database refuses
 *               them (foreign key 23503) and the whole statement is undone
 * Returns true when the email was saved, false when the lead refused (nothing saved).
 */
export async function saveEmail(db: Db, n: NewEmail): Promise<boolean> {
  const cutoff = new Date(Date.now() - LEAD_HOLD_MS);
  const now = new Date();
  // lower(email) has no Drizzle operator, so these two are small sql fragments.
  const sameAddress = sql`lower(${leads.email}) = ${n.recipient}`;
  const thisLead = n.leadId ? eq(leads.id, n.leadId) : sameAddress;

  const claimed = db.$with("claimed").as(
    db
      .update(leads)
      .set({ heldBy: n.me, heldAt: now, emailId: n.id, contactedAt: null })
      .where(
        and(
          thisLead,
          isNull(leads.contactedAt),
          or(isNull(leads.heldBy), lte(leads.heldAt, cutoff), and(eq(leads.heldBy, n.me), isNull(leads.emailId))),
        ),
      )
      .returning({ email: leads.email, name: leads.name }),
  );

  // A full row for the emails table (an insert-from-select must list every column, in order).
  const row = (recipientEmail: SQL<string>, recipientName: SQL<string | null>) => ({
    id: sql<string>`${n.id}::text`.as("id"),
    ownerId: sql<string>`${n.me}::text`.as("ownerId"),
    token: sql<string>`${n.token}::text`.as("token"),
    recipientEmail: recipientEmail.as("recipientEmail"),
    recipientName: recipientName.as("recipientName"),
    label: sql<string | null>`${n.label}::text`.as("label"),
    status: sql<"draft">`'draft'::text`.as("status"),
    createdAt: sql<Date>`${now}::timestamptz`.as("createdAt"),
    sentAt: sql<Date | null>`NULL::timestamptz`.as("sentAt"),
    firstOpenAt: sql<Date | null>`NULL::timestamptz`.as("firstOpenAt"),
    lastOpenAt: sql<Date | null>`NULL::timestamptz`.as("lastOpenAt"),
    openCount: sql<number>`0`.as("openCount"),
    maybeCount: sql<number>`0`.as("maybeCount"),
    clickCount: sql<number>`0`.as("clickCount"),
    shareToken: sql<string | null>`NULL::text`.as("shareToken"),
    notes: sql<string | null>`${n.notes}::text`.as("notes"),
    threadId: sql<string | null>`NULL::text`.as("threadId"),
    step: sql<number>`1`.as("step"),
    followUpAt: sql<Date | null>`NULL::timestamptz`.as("followUpAt"),
    followUpIf: sql<"always" | "not_opened" | null>`${n.followUpIf ?? null}::text`.as("followUpIf"),
    followUpDoneAt: sql<Date | null>`NULL::timestamptz`.as("followUpDoneAt"),
  });

  // The email: from the claimed lead when there is one, else the typed address, but the typed
  // address only counts when it is not in the lead list at all (and never when a lead was picked).
  const wasClaimed = exists(db.select({ one: sql`1` }).from(claimed));
  const notInList = n.leadId ? sql`false` : notExists(db.select({ one: sql`1` }).from(leads).where(sameAddress));
  const saved = db.$with("saved").as(
    db
      .insert(emails)
      .select(
        db
          .select(
            row(
              sql<string>`coalesce((select ${claimed.email} from ${claimed}), ${n.recipient}::text)`,
              sql<string | null>`(select ${claimed.name} from ${claimed})`,
            ),
          )
          .from(sql`(select 1) as one`)
          .where(or(wasClaimed, notInList)),
      )
      .returning({ id: emails.id }),
  );

  try {
    if (n.urls.length) {
      await db
        .with(claimed, saved)
        .insert(links)
        .values(n.urls.map((url, i) => ({ emailId: n.id, position: i + 1, url })));
      return true;
    }
    const rows = await db.with(claimed, saved).select({ id: saved.id }).from(saved);
    return rows.length > 0;
  } catch (err) {
    const code = (err as { cause?: { code?: string } })?.cause?.code ?? (err as { code?: string })?.code;
    if (code === "23503" && n.urls.length) return false;
    throw err;
  }
}

export type NewFollowUp = {
  id: string;
  token: string;
  me: string;
  /** The email being followed up. */
  parentId: string;
  /** The address the form showed. It must be the same address as the parent's. */
  recipient: string;
  label: string | null;
  notes: string | null;
  urls: string[];
  /** The person's own rule when automatic reminders are on (else null). It marks the email "remind me after it is sent"; markSent sets the date. */
  followUpIf?: "always" | "not_opened" | null;
};

/**
 * Saves the next email in a chain (a follow-up) in ONE statement. This is the only way past the lead lock,
 * and it opens only for the person who sent the email being followed up:
 *  saved  - the new email, copied from the parent: same person, step + 1, same chain. It is saved only when
 *           the parent is this person's own, is sent, still has no next step, and the address is the parent's
 *  done   - the parent's reminder (if it has one) is marked done, only if the new email was saved
 *  links  - tied to the new email (a foreign key failure undoes the whole statement)
 * The lead list is never touched, so a contacted lead stays contacted.
 * Returns true when saved, false when nothing was (not yours, not sent, address changed, or it has a follow-up already).
 */
export async function saveFollowUp(db: Db, n: NewFollowUp): Promise<boolean> {
  const now = new Date();
  const p = alias(emails, "p");
  const chainOf = sql`coalesce(${p.threadId}, ${p.id})`;

  const text = <T extends string | null>(v: T, name: string) => sql<T>`${v}::text`.as(name);
  const saved = db.$with("saved").as(
    db
      .insert(emails)
      .select(
        db
          .select({
            id: text(n.id, "id"),
            ownerId: text(n.me, "ownerId"),
            token: text(n.token, "token"),
            recipientEmail: sql<string>`${p.recipientEmail}`.as("recipientEmail"),
            recipientName: sql<string | null>`${p.recipientName}`.as("recipientName"),
            label: text(n.label, "label"),
            status: sql<"draft">`'draft'::text`.as("status"),
            createdAt: sql<Date>`${now}::timestamptz`.as("createdAt"),
            sentAt: sql<Date | null>`NULL::timestamptz`.as("sentAt"),
            firstOpenAt: sql<Date | null>`NULL::timestamptz`.as("firstOpenAt"),
            lastOpenAt: sql<Date | null>`NULL::timestamptz`.as("lastOpenAt"),
            openCount: sql<number>`0`.as("openCount"),
            maybeCount: sql<number>`0`.as("maybeCount"),
            clickCount: sql<number>`0`.as("clickCount"),
            shareToken: sql<string | null>`NULL::text`.as("shareToken"),
            notes: text(n.notes, "notes"),
            threadId: sql<string>`${chainOf}`.as("threadId"),
            step: sql<number>`${p.step} + 1`.as("step"),
            followUpAt: sql<Date | null>`NULL::timestamptz`.as("followUpAt"),
            followUpIf: sql<"always" | "not_opened" | null>`${n.followUpIf ?? null}::text`.as("followUpIf"),
            followUpDoneAt: sql<Date | null>`NULL::timestamptz`.as("followUpDoneAt"),
          })
          .from(p)
          .where(
            and(
              eq(p.id, n.parentId),
              eq(p.ownerId, n.me),
              isNotNull(p.sentAt),
              // lower(email) has no Drizzle operator, so this is a small sql fragment.
              sql`lower(${p.recipientEmail}) = ${n.recipient}`,
              // No second follow-up for the same step.
              notExists(
                db
                  .select({ one: sql`1` })
                  .from(emails)
                  .where(and(sql`${emails.threadId} = ${chainOf}`, sql`${emails.step} = ${p.step} + 1`)),
              ),
            ),
          ),
      )
      .returning({ id: emails.id }),
  );
  const done = db.$with("done").as(
    db
      .update(emails)
      .set({ followUpDoneAt: sql`coalesce(${emails.followUpDoneAt}, ${now}::timestamptz)` })
      .where(and(eq(emails.id, n.parentId), isNotNull(emails.followUpAt), exists(db.select({ one: sql`1` }).from(saved))))
      .returning({ id: emails.id }),
  );

  try {
    if (n.urls.length) {
      await db
        .with(saved, done)
        .insert(links)
        .values(n.urls.map((url, i) => ({ emailId: n.id, position: i + 1, url })));
      return true;
    }
    const rows = await db.with(saved, done).select({ id: saved.id }).from(saved);
    return rows.length > 0;
  } catch (err) {
    const code = (err as { cause?: { code?: string } })?.cause?.code ?? (err as { code?: string })?.code;
    if (code === "23503" && n.urls.length) return false;
    throw err;
  }
}

/**
 * Marks an email sent in ONE statement: the email becomes sent and, if it holds a lead, that lead becomes
 * contacted. The status is worked out from the totals already stored.
 *
 * Automatic reminders: a new email made while the person's follow-up setting is on carries a rule
 * (follow_up_if) but no date. Here, the first time it is sent, the date becomes the sent time plus the
 * owner's own number of days. A reminder that already has a date, or is done, is left alone.
 * Returns the ids of the emails changed (empty when it isn't found or isn't yours).
 */
export async function markSentIn(db: Db, where: SQL | undefined): Promise<{ id: string }[]> {
  const sentTime = sql`coalesce(${emails.sentAt}, ${at(new Date())})`;
  const ownersDays = sql`(select ${users.followUpDays} from ${users} where ${users.id} = ${emails.ownerId})`;
  const done = db.$with("done").as(
    db
      .update(emails)
      .set({
        sentAt: sentTime,
        followUpAt: sql`CASE WHEN ${emails.followUpAt} is null AND ${emails.followUpIf} is not null AND ${emails.followUpDoneAt} is null THEN ${sentTime} + ${ownersDays} * interval '1 day' ELSE ${emails.followUpAt} END`,
        status: sql`CASE WHEN ${emails.clickCount} > 0 THEN 'clicked' WHEN ${emails.openCount} > 0 THEN 'opened' WHEN ${emails.maybeCount} > 0 THEN 'maybe' ELSE 'sent' END`,
      })
      .where(where)
      .returning({ id: emails.id }),
  );
  const lead = db.$with("lead").as(
    db
      .update(leads)
      .set({ contactedAt: new Date() })
      .where(and(inArray(leads.emailId, db.select({ id: done.id }).from(done)), isNull(leads.contactedAt), isNotNull(leads.heldAt)))
      .returning({ id: leads.id }),
  );
  return db.with(done, lead).select({ id: done.id }).from(done);
}

/**
 * Back to a draft in ONE statement; a lead it had made contacted goes back to held and its two days start again.
 * A reminder that was not done is cleared. Its rule stays, so sending it again sets a fresh date.
 */
export async function markNotSentIn(db: Db, where: SQL | undefined): Promise<{ id: string }[]> {
  const done = db.$with("done").as(
    db
      .update(emails)
      .set({ sentAt: null, status: "draft", followUpAt: sql`CASE WHEN ${emails.followUpDoneAt} is null THEN NULL ELSE ${emails.followUpAt} END` })
      .where(where)
      .returning({ id: emails.id }),
  );
  const lead = db.$with("lead").as(
    db
      .update(leads)
      .set({ contactedAt: null, heldAt: new Date() })
      .where(and(inArray(leads.emailId, db.select({ id: done.id }).from(done)), isNotNull(leads.contactedAt)))
      .returning({ id: leads.id }),
  );
  return db.with(done, lead).select({ id: done.id }).from(done);
}

export type LastSent = { id: string; step: number; name: string; subject: string | null } | null;

/**
 * The newest SENT email this person wrote to this address (lower-case) that has no follow-up yet, or null.
 * Only the person's own emails are looked at. A follow-up goes after the end of a chain, so a chain's
 * newest sent step is the one returned.
 */
export async function lastSentTo(db: Db, ownerId: string, address: string): Promise<LastSent> {
  const next = alias(emails, "next");
  const [row] = await db
    .select({ id: emails.id, step: emails.step, name: emails.recipientName, address: emails.recipientEmail, subject: emails.label })
    .from(emails)
    .where(
      and(
        eq(emails.ownerId, ownerId),
        isNotNull(emails.sentAt),
        // lower(email) has no Drizzle operator, so this is a small sql fragment.
        sql`lower(${emails.recipientEmail}) = ${address}`,
        notExists(
          db
            .select({ one: sql`1` })
            .from(next)
            .where(and(sql`${next.threadId} = coalesce(${emails.threadId}, ${emails.id})`, sql`${next.step} = ${emails.step} + 1`)),
        ),
      ),
    )
    .orderBy(desc(emails.sentAt))
    .limit(1);
  if (!row) return null;
  return { id: row.id, step: row.step, name: row.name?.trim().split(/\s+/)[0] || row.address, subject: row.subject };
}
