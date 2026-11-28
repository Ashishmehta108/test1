"use server";

import { and, eq, or, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { requireAdmin, requireUser } from "@/lib/auth";
import { getDb } from "@/db";
import { leads } from "@/db/schema";
import { isEmail } from "@/lib/format";
import { newId } from "@/lib/ids";
import { LEAD_FIELDS, openNow, type LeadField, type LeadFormState } from "@/lib/leads";

const TAKEN = "That email is already in the lead list.";
const BAD_EMAIL = "That email address doesn't look right. It should look like priya@acme.com.";
const LOCKED = "The email can only change while the lead is open. The other details can still be edited.";

/** What was typed, trimmed and cut to length. Empty details become null. */
function read(form: FormData) {
  const values: Partial<Record<LeadField, string>> = {};
  const clean: Record<string, string | null> = {};
  for (const { key } of LEAD_FIELDS) {
    const raw = form.get(key);
    const v = typeof raw === "string" ? raw.trim().slice(0, key === "notes" ? 2000 : 200) : "";
    values[key] = v;
    clean[key] = v || null;
  }
  const email = (values.email ?? "").toLowerCase();
  values.email = email;
  return { values, clean, email };
}

function check(email: string, values: Partial<Record<LeadField, string>>): LeadFormState | null {
  if (!email) return { error: "Add an email address.", field: "email", values };
  if (!isEmail(email)) return { error: BAD_EMAIL, field: "email", values };
  return null;
}

function codeOf(err: unknown): string | undefined {
  return (err as { cause?: { code?: string } })?.cause?.code ?? (err as { code?: string })?.code;
}

/** Anyone signed in can add a lead. The same address can't be added twice. */
export async function addLead(_prev: LeadFormState, form: FormData): Promise<LeadFormState> {
  const user = await requireUser();
  const { values, clean, email } = read(form);
  const bad = check(email, values);
  if (bad) return bad;

  try {
    const db = await getDb();
    await db.insert(leads).values({
      id: newId(),
      email,
      name: clean.name,
      company: clean.company,
      title: clean.title,
      phone: clean.phone,
      website: clean.website,
      city: clean.city,
      country: clean.country,
      industry: clean.industry,
      source: clean.source,
      tags: clean.tags,
      notes: clean.notes,
      addedBy: user.id,
    });
  } catch (err) {
    // The database itself refuses a second copy of an address, even from two saves at once.
    if (codeOf(err) === "23505") return { error: TAKEN, field: "email", values };
    console.error("[tracker] could not add lead", err);
    return { error: "Couldn't save just now. Please try again.", values };
  }
  revalidatePath("/leads");
  return { saved: Date.now() };
}

/** Anyone can edit the details. The email itself only changes while the lead is open. */
export async function updateLead(leadId: string, _prev: LeadFormState, form: FormData): Promise<LeadFormState> {
  await requireUser();
  const { values, clean, email } = read(form);
  const bad = check(email, values);
  if (bad) return bad;

  try {
    const db = await getDb();
    // One statement: the row changes only if the email is unchanged or the lead is open.
    const [done] = await db
      .update(leads)
      .set({
        email,
        name: clean.name,
        company: clean.company,
        title: clean.title,
        phone: clean.phone,
        website: clean.website,
        city: clean.city,
        country: clean.country,
        industry: clean.industry,
        source: clean.source,
        tags: clean.tags,
        notes: clean.notes,
      })
      .where(and(eq(leads.id, leadId), or(sql`lower(${leads.email}) = ${email}`, openNow())))
      .returning({ id: leads.id });
    if (!done) {
      const [still] = await db.select({ id: leads.id }).from(leads).where(eq(leads.id, leadId)).limit(1);
      if (!still) return { error: "That lead is no longer in the list.", values };
      return { error: LOCKED, field: "email", values };
    }
  } catch (err) {
    if (codeOf(err) === "23505") return { error: TAKEN, field: "email", values };
    console.error("[tracker] could not update lead", err);
    return { error: "Couldn't save just now. Please try again.", values };
  }
  revalidatePath("/leads");
  return { saved: Date.now() };
}

/** Admin only, and only while the lead is open (nobody is emailing it, nobody has contacted it). */
export async function deleteLead(leadId: string): Promise<void> {
  await requireAdmin();
  const db = await getDb();
  await db.delete(leads).where(and(eq(leads.id, leadId), openNow()));
  revalidatePath("/leads");
}

/** Admin only: makes a held or contacted lead open again. The old email stays in its owner's results. */
export async function unlockLead(leadId: string): Promise<void> {
  await requireAdmin();
  const db = await getDb();
  await db.update(leads).set({ heldBy: null, heldAt: null, emailId: null, contactedAt: null }).where(eq(leads.id, leadId));
  revalidatePath("/leads");
}

/**
 * Admin only: empties the whole lead list, held and contacted leads included.
 * Tracked emails are not touched; they don't depend on leads.
 */
export async function deleteAllLeads(): Promise<void> {
  await requireAdmin();
  const db = await getDb();
  await db.delete(leads);
  revalidatePath("/leads");
}
