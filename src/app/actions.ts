"use server";

import bcrypt from "bcryptjs";
import { and, eq, exists, gt, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { redirect } from "next/navigation";
import { createSession, destroySession, requireAdmin, requireUser, type User } from "@/lib/auth";
import { at, getDb } from "@/db";
import { FOLLOW_UP_RULES, clickEvents, emails, leads, openEvents, sessions, users } from "@/db/schema";
import { isEmail } from "@/lib/format";
import { lastSentTo, markNotSentIn, markSentIn, saveEmail, saveFollowUp, type LastSent } from "@/lib/lead-claim";
import { leadState, lockMessage } from "@/lib/leads";
import { newId, randomToken } from "@/lib/ids";
import { linksIn, MAX_NOTES, subjectOf } from "@/lib/notes";
import { recompute } from "@/lib/track";
import { getSettings } from "@/lib/user-settings";

const INVITE_HOURS = 72;

function text(form: FormData, key: string): string {
  const v = form.get(key);
  return typeof v === "string" ? v.trim() : "";
}

function back(path: string, params: Record<string, string>): never {
  const qs = new URLSearchParams(params).toString();
  redirect(qs ? `${path}?${qs}` : path);
}

/** This email, as long as it's the person's own (an admin may touch anyone's). */
function emailOf(user: User, emailId: string) {
  return user.role === "admin" ? eq(emails.id, emailId) : and(eq(emails.id, emailId), eq(emails.ownerId, user.id));
}

/* ---------- Signing in ---------- */

export async function login(form: FormData) {
  const email = text(form, "email").toLowerCase();
  const password = text(form, "password");
  const db = await getDb();
  const [user] = await db
    .select({ id: users.id, passwordHash: users.passwordHash, active: users.active })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);
  const ok = user?.passwordHash && user.active && (await bcrypt.compare(password, user.passwordHash));
  if (!ok) back("/login", { error: "wrong", email });
  await createSession(user!.id);
  redirect("/");
}

export async function logout() {
  await destroySession();
  redirect("/login");
}

export async function acceptInvite(form: FormData) {
  const token = text(form, "token");
  const password = text(form, "password");
  const confirm = text(form, "confirm");
  const path = `/invite/${encodeURIComponent(token)}`;

  if (password.length < 8) back(path, { error: "short" });
  if (password !== confirm) back(path, { error: "match" });

  const db = await getDb();
  const [user] = await db
    .update(users)
    .set({ passwordHash: await bcrypt.hash(password, 10), inviteToken: null, inviteExpires: null })
    .where(and(eq(users.inviteToken, token), gt(users.inviteExpires, new Date()), eq(users.active, true)))
    .returning({ id: users.id });
  if (!user) back(path, { error: "expired" });
  await createSession(user.id);
  redirect("/?welcome=1");
}

export async function changePassword(form: FormData) {
  const user = await requireUser();
  const current = text(form, "current");
  const next = text(form, "password");
  const db = await getDb();
  const [row] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, user.id)).limit(1);
  if (!row?.passwordHash || !(await bcrypt.compare(current, row.passwordHash))) back("/account", { error: "current" });
  if (next.length < 8) back("/account", { error: "short" });
  await db.update(users).set({ passwordHash: await bcrypt.hash(next, 10) }).where(eq(users.id, user.id));
  back("/account", { ok: "password" });
}

/* ---------- Tracked emails ---------- */

export type TrackState = { errors?: { recipient?: string; notes?: string }; message?: string };

/**
 * Saves a new tracked email, then goes to its page with the steps to follow.
 * Problems come back to the form (nothing typed is lost) instead of opening another page.
 * When the email is for a lead on the team list (picked by "leadId", or typed in), the lead
 * is claimed in the same single statement (see saveEmail), so two people can never both
 * email the same lead.
 */
export async function createEmail(_prev: TrackState, form: FormData): Promise<TrackState> {
  const user = await requireUser();
  const leadId = text(form, "leadId") || null;
  const recipient = text(form, "recipient").toLowerCase();
  const notes = text(form, "notes");
  const followUpOf = text(form, "followUpOf") || null;

  const errors: NonNullable<TrackState["errors"]> = {};
  if (!leadId) {
    if (!recipient) errors.recipient = "Required";
    else if (!isEmail(recipient)) errors.recipient = "That email address doesn't look right. It should look like priya@acme.com.";
  }
  if (notes.length > MAX_NOTES) errors.notes = `Keep notes under ${MAX_NOTES.toLocaleString("en")} characters.`;
  if (errors.recipient || errors.notes) return { errors };

  const id = newId();
  // With automatic reminders on, the email is marked "remind me after it's sent" (see markSent).
  const mine = await getSettings(user.id);
  const autoRule = mine.followUpAuto ? mine.followUpIf : null;
  if (followUpOf) return createFollowUp(id, user, followUpOf, recipient, notes, autoRule);
  try {
    const db = await getDb();
    const saved = await saveEmail(db, {
      id,
      token: randomToken(22),
      me: user.id,
      leadId,
      recipient,
      label: subjectOf(notes) || null,
      notes: notes || null,
      urls: linksIn(notes),
      followUpIf: autoRule,
    });
    if (saved) {
      revalidatePath("/leads");
      redirect(`/emails/${id}`);
    }

    // Nothing was saved, so the lead is the reason. Find out who has it.
    const [lead] = await db
      .select({ heldBy: leads.heldBy, heldAt: leads.heldAt, contactedAt: leads.contactedAt, emailId: leads.emailId, who: users.name })
      .from(leads)
      .leftJoin(users, eq(users.id, leads.heldBy))
      // lower(email) has no Drizzle operator, so this one is a small sql fragment.
      .where(leadId ? eq(leads.id, leadId) : sql`lower(${leads.email}) = ${recipient}`)
      .limit(1);
    if (!lead) return { message: "That lead is no longer in the list. Pick another, or type an address." };
    // Their own draft for this lead: open it instead of making a second one.
    if (lead.heldBy === user.id && !lead.contactedAt && lead.emailId) redirect(`/emails/${lead.emailId}`);
    const state = leadState(lead);
    if (state === "contacted") return { message: lockMessage(state, lead.who, lead.contactedAt) };
    if (state === "held") return { message: lockMessage(state, lead.who, lead.heldAt) };
    return { message: "Couldn't save just now. Please try again." };
  } catch (err) {
    // redirect() works by throwing; let it through.
    if (isRedirectError(err)) throw err;
    console.error("[tracker] could not save email", err);
    return { message: "Couldn't save just now. Nothing was lost, so please try again." };
  }
}

/** What the Track pop-up needs from this person's settings, to say what reminder a new email will get. */
export async function trackSettings(): Promise<{ auto: boolean; days: number; rule: "always" | "not_opened" }> {
  const user = await requireUser();
  const mine = await getSettings(user.id);
  return { auto: mine.followUpAuto, days: mine.followUpDays, rule: mine.followUpIf };
}

/**
 * The newest SENT email this person wrote to this address that has no follow-up yet, or null.
 * Only their own emails are ever looked at. A follow-up goes after the end of the chain, so the
 * newest sent email of the chain is the one returned (and one that already has a next step is skipped).
 */
export async function findLastSent(address: string): Promise<LastSent> {
  const user = await requireUser();
  const to = address.trim().toLowerCase();
  if (!isEmail(to)) return null;
  return lastSentTo(await getDb(), user.id, to);
}

/**
 * The next email in a chain. It is saved by saveFollowUp (one statement), which is the only way past the lead lock,
 * and only for the person who sent the email being followed up. The address is the parent's, never a new one.
 */
async function createFollowUp(id: string, user: User, parentId: string, recipient: string, notes: string, autoRule: "always" | "not_opened" | null): Promise<TrackState> {
  try {
    const db = await getDb();
    const saved = await saveFollowUp(db, {
      id,
      token: randomToken(22),
      me: user.id,
      parentId,
      recipient,
      label: subjectOf(notes) || null,
      notes: notes || null,
      urls: linksIn(notes),
      followUpIf: autoRule,
    });
    if (saved) {
      revalidatePath("/");
      revalidatePath("/leads");
      revalidatePath(`/emails/${parentId}`);
      redirect(`/emails/${id}`);
    }
    // Nothing was saved. Say which reason it was.
    const [parent] = await db
      .select({ sentAt: emails.sentAt, ownerId: emails.ownerId, recipient: emails.recipientEmail })
      .from(emails)
      .where(and(eq(emails.id, parentId), eq(emails.ownerId, user.id)))
      .limit(1);
    if (!parent) return { message: "Only the person who sent the first email can follow it up." };
    if (!parent.sentAt) return { message: "Mark the first email as sent, then write the follow-up." };
    if (parent.recipient.toLowerCase() !== recipient) return { message: "A follow-up goes to the same person as the first email." };
    return { message: "This email already has a follow-up. Open it from the email's page." };
  } catch (err) {
    if (isRedirectError(err)) throw err;
    console.error("[tracker] could not save follow-up", err);
    return { message: "Couldn't save just now. Nothing was lost, so please try again." };
  }
}

/* ---------- Follow-up reminders ---------- */

const REMINDER_DAY = 86_400_000;

/**
 * Sets (or changes) the reminder on one of your own sent emails. `at` is the start of the day to follow up
 * (the browser works it out in the person's own time zone). `rule` is "not_opened" (skip it if they open it) or "always".
 */
export async function setFollowUp(emailId: string, rule: string, at: string) {
  const user = await requireUser();
  const when = new Date(at);
  const now = Date.now();
  if (!(FOLLOW_UP_RULES as readonly string[]).includes(rule) || Number.isNaN(when.getTime())) return;
  // A sensible window: from yesterday (a time zone's "today") to about two years ahead.
  if (when.getTime() < now - 2 * REMINDER_DAY || when.getTime() > now + 730 * REMINDER_DAY) return;
  const db = await getDb();
  await db
    .update(emails)
    .set({ followUpAt: when, followUpIf: rule as (typeof FOLLOW_UP_RULES)[number], followUpDoneAt: null })
    .where(and(eq(emails.id, emailId), eq(emails.ownerId, user.id), isNotNull(emails.sentAt)));
  revalidatePath("/");
  revalidatePath(`/emails/${emailId}`);
}

/** Pushes a reminder back by 1 or 3 days from now. */
export async function snoozeFollowUp(emailId: string, days: number) {
  const user = await requireUser();
  if (days !== 1 && days !== 3) return;
  const db = await getDb();
  await db
    .update(emails)
    .set({ followUpAt: new Date(Date.now() + days * REMINDER_DAY), followUpDoneAt: null })
    .where(and(eq(emails.id, emailId), eq(emails.ownerId, user.id), isNotNull(emails.followUpAt)));
  revalidatePath("/");
  revalidatePath(`/emails/${emailId}`);
}

/** "No follow-up needed": the reminder is finished. */
export async function doneFollowUp(emailId: string) {
  const user = await requireUser();
  const db = await getDb();
  await db
    .update(emails)
    .set({ followUpDoneAt: new Date() })
    .where(and(eq(emails.id, emailId), eq(emails.ownerId, user.id), isNotNull(emails.followUpAt), isNull(emails.followUpDoneAt)));
  revalidatePath("/");
  revalidatePath(`/emails/${emailId}`);
}

export async function markSent(emailId: string) {
  const user = await requireUser();
  const db = await getDb();
  const rows = await markSentIn(db, emailOf(user, emailId));
  if (!rows.length) redirect("/");
  revalidatePath(`/emails/${emailId}`);
  revalidatePath("/leads");
}

export async function markNotSent(emailId: string) {
  const user = await requireUser();
  const db = await getDb();
  const rows = await markNotSentIn(db, emailOf(user, emailId));
  if (!rows.length) redirect("/");
  revalidatePath(`/emails/${emailId}`);
  revalidatePath("/leads");
}

export async function deleteEmail(emailId: string) {
  const user = await requireUser();
  const db = await getDb();
  // One statement: a lead that was only held is freed, then the email goes.
  // A contacted lead stays contacted (the database just clears its link to the deleted email).
  const freed = db.$with("freed").as(
    db
      .update(leads)
      .set({ heldBy: null, heldAt: null, emailId: null })
      .where(and(eq(leads.emailId, emailId), isNull(leads.contactedAt), exists(db.select({ one: sql`1` }).from(emails).where(emailOf(user, emailId)))))
      .returning({ id: leads.id }),
  );
  const gone = db.$with("gone").as(db.delete(emails).where(emailOf(user, emailId)).returning({ id: emails.id }));
  const rows = await db.with(freed, gone).select({ id: gone.id }).from(gone);
  revalidatePath("/leads");
  redirect(rows.length ? "/?deleted=1" : "/");
}

/** "That was me" — the sender says an open or click wasn't the recipient. */
export async function ignoreEvent(emailId: string, type: "open" | "click", eventId: number) {
  const user = await requireUser();
  const db = await getDb();
  const change = { kind: "ignored" as const, reason: `Marked as not them by ${user.name}` };
  // The event only changes when its email is one this person is allowed to touch.
  const mine = exists(db.select({ one: sql`1` }).from(emails).where(emailOf(user, emailId)));
  const [done] =
    type === "open"
      ? await db
          .update(openEvents)
          .set(change)
          .where(and(eq(openEvents.id, eventId), eq(openEvents.emailId, emailId), mine))
          .returning({ id: openEvents.id })
      : await db
          .update(clickEvents)
          .set(change)
          .where(and(eq(clickEvents.id, eventId), eq(clickEvents.emailId, emailId), mine))
          .returning({ id: clickEvents.id });
  if (!done) redirect("/");
  await recompute(emailId);
  revalidatePath(`/emails/${emailId}`);
}

/* ---------- Team (admin) ---------- */

export async function inviteUser(form: FormData) {
  await requireAdmin();
  const name = text(form, "name");
  const email = text(form, "email").toLowerCase();
  if (!name) back("/team", { error: "name", email });
  if (!isEmail(email)) back("/team", { error: "email", name });

  const db = await getDb();
  const id = newId();
  // The email address is unique in the database, so a duplicate simply inserts nothing.
  const [created] = await db
    .insert(users)
    .values({ id, email, name, role: "user", inviteToken: randomToken(32), inviteExpires: new Date(Date.now() + INVITE_HOURS * 3_600_000) })
    .onConflictDoNothing({ target: users.email })
    .returning({ id: users.id });
  if (!created) back("/team", { error: "exists", name, email });
  back("/team", { invited: id });
}

export type EditMemberState = {
  error?: string;
  field?: "name" | "email";
  /** What was typed, so it is still there after a problem. */
  values?: { name: string; email: string };
  saved?: number;
};

const EMAIL_TAKEN = "Someone else on the team already uses that email.";

/** The admin changes someone's name or the email they sign in with. */
export async function updateMember(userId: string, _prev: EditMemberState, form: FormData): Promise<EditMemberState> {
  await requireAdmin();
  const name = text(form, "name").slice(0, 80);
  const email = text(form, "email").toLowerCase();
  const values = { name, email };
  if (!name) return { error: "Add their name so you can tell people apart.", field: "name", values };
  if (!isEmail(email)) return { error: "That email address doesn't look right. It should look like riya@acme.com.", field: "email", values };

  try {
    const db = await getDb();
    const [taken] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.email, email), ne(users.id, userId)))
      .limit(1);
    if (taken) return { error: EMAIL_TAKEN, field: "email", values };

    const [done] = await db.update(users).set({ name, email }).where(eq(users.id, userId)).returning({ id: users.id });
    if (!done) return { error: "That person is no longer on the team.", values };
  } catch (err) {
    // Two saves at the same moment: the database itself refuses the second use of an email.
    const code = (err as { code?: string; cause?: { code?: string } })?.cause?.code ?? (err as { code?: string })?.code;
    if (code === "23505") return { error: EMAIL_TAKEN, field: "email", values };
    console.error("[tracker] could not update person", err);
    return { error: "Couldn't save just now. Please try again.", values };
  }
  revalidatePath("/", "layout");
  return { saved: Date.now() };
}

export async function renewInvite(userId: string) {
  await requireAdmin();
  const db = await getDb();
  await db
    .update(users)
    .set({ inviteToken: randomToken(32), inviteExpires: new Date(Date.now() + INVITE_HOURS * 3_600_000) })
    .where(and(eq(users.id, userId), isNull(users.passwordHash)));
  back("/team", { invited: userId });
}

export async function setActive(userId: string, active: boolean) {
  const admin = await requireAdmin();
  if (userId === admin.id) back("/team", { error: "self" });
  const db = await getDb();
  await db.update(users).set({ active }).where(eq(users.id, userId));
  if (!active) await db.delete(sessions).where(eq(sessions.userId, userId));
  revalidatePath("/team");
}

/** Removes a person for good, together with the emails they tracked. Admins only, never yourself. */
export async function deleteUser(userId: string) {
  const admin = await requireAdmin();
  if (userId === admin.id) back("/team", { error: "self" });
  const db = await getDb();
  // Their emails go first (opens, clicks and links go with each email), then the person.
  // One statement, so it either all happens or none of it does.
  await db.execute(sql`
    WITH gone AS (DELETE FROM emails WHERE owner_id = ${userId})
    DELETE FROM users WHERE id = ${userId}`);
  back("/team", { removed: "1" });
}
