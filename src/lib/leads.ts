/**
 * The shared contract for the team lead list. Every lead file builds on these names,
 * so the page, the actions, the CSV import/export and the Track pop-up agree.
 *
 * States (worked out from the lock columns, nothing else stored):
 *  - open:      nobody holds it, or a hold that was never sent is older than LEAD_HOLD_DAYS
 *  - held:      someone made a tracked email for it in the last LEAD_HOLD_DAYS and hasn't sent it
 *  - contacted: that email was marked as sent. Locked; only an admin can unlock.
 */
import { and, eq, ilike, isNotNull, isNull, gt, lte, or, type SQL } from "drizzle-orm";
import { leads } from "@/db/schema";

export const LEAD_HOLD_DAYS = 2;
export const LEAD_HOLD_MS = LEAD_HOLD_DAYS * 86_400_000;
export const LEADS_PAGE_SIZE = 100;
// One insert statement carries 14 values per row; Postgres allows 65,535 values in one statement (4,000 x 14 = 56,000).
export const MAX_IMPORT_ROWS = 4_000;
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

export type LeadState = "open" | "held" | "contacted";

/** The editable details of a lead (what a CSV row, the Add form and the export carry). */
export const LEAD_FIELDS = [
  { key: "email", label: "Email" },
  { key: "name", label: "Name" },
  { key: "company", label: "Company" },
  { key: "title", label: "Job title" },
  { key: "phone", label: "Phone" },
  { key: "website", label: "Website" },
  { key: "city", label: "City" },
  { key: "country", label: "Country" },
  { key: "industry", label: "Industry" },
  { key: "source", label: "Source" },
  { key: "tags", label: "Tags" },
  { key: "notes", label: "Notes" },
] as const;
export type LeadField = (typeof LEAD_FIELDS)[number]["key"];
export type LeadDetails = { email: string } & Partial<Record<Exclude<LeadField, "email">, string | null>>;

/** One row as the Leads page shows it. */
export type LeadRow = LeadDetails & {
  id: string;
  createdAt: Date;
  state: LeadState;
  heldBy: string | null;
  heldByName: string | null;
  heldAt: Date | null;
  contactedAt: Date | null;
  emailId: string | null;
};

/** What the Track pop-up needs to start an email from a lead. */
export type LeadPick = { id: string; email: string; name: string | null; company: string | null };

/* ---------- State, in SQL and in JS (same rule both places) ---------- */

/** A hold younger than LEAD_HOLD_DAYS that hasn't been sent. */
export function heldNow(now = Date.now()): SQL {
  return and(isNull(leads.contactedAt), isNotNull(leads.heldAt), gt(leads.heldAt, new Date(now - LEAD_HOLD_MS)))!;
}
export function contactedNow(): SQL {
  return isNotNull(leads.contactedAt);
}
/** Not sent, and either never held or the hold has run out. */
export function openNow(now = Date.now()): SQL {
  return and(isNull(leads.contactedAt), or(isNull(leads.heldAt), lte(leads.heldAt, new Date(now - LEAD_HOLD_MS))))!;
}

export function leadState(l: { heldAt: Date | null; contactedAt: Date | null }, now = Date.now()): LeadState {
  if (l.contactedAt) return "contacted";
  if (l.heldAt && now - l.heldAt.getTime() < LEAD_HOLD_MS) return "held";
  return "open";
}

/* ---------- Filters (all in the address bar; the page and the export read the same ones) ---------- */

export const LEAD_TABS = [
  { key: "all", label: "All" },
  { key: "open", label: "Open" },
  { key: "held", label: "Held" },
  { key: "contacted", label: "Contacted" },
  { key: "mine", label: "Mine" },
] as const;
export type LeadTab = (typeof LEAD_TABS)[number]["key"];

/** Dropdown filters; each matches one column exactly (tag matches one tag inside `tags`). */
export const LEAD_FILTER_KEYS = ["company", "industry", "country", "source", "tag", "by"] as const;
export type LeadFilterKey = (typeof LEAD_FILTER_KEYS)[number];

export type LeadFilters = {
  tab: LeadTab;
  q: string;
  page: number;
} & Partial<Record<LeadFilterKey, string>>;

type SP = Record<string, string | string[] | undefined> | URLSearchParams;

export function readLeadFilters(sp: SP): LeadFilters {
  const get = (k: string) => {
    const v = sp instanceof URLSearchParams ? sp.get(k) : sp[k];
    return typeof v === "string" ? v.trim().slice(0, 120) : "";
  };
  const tab = (LEAD_TABS.find((t) => t.key === get("show"))?.key ?? "all") as LeadTab;
  const out: LeadFilters = { tab, q: get("q").slice(0, 100), page: Math.max(1, Number.parseInt(get("page"), 10) || 1) };
  for (const k of LEAD_FILTER_KEYS) {
    const v = get(k);
    if (v) out[k] = v;
  }
  return out;
}

/** Filters back to a query string (page and tab "all" left out when default). */
export function leadFiltersQuery(f: LeadFilters, patch: Partial<Record<keyof LeadFilters | "show", string | number>> = {}): string {
  const p = new URLSearchParams();
  const merged: Record<string, string | number | undefined> = { show: f.tab === "all" ? "" : f.tab, q: f.q, page: f.page > 1 ? f.page : "" };
  for (const k of LEAD_FILTER_KEYS) merged[k] = f[k];
  Object.assign(merged, patch);
  for (const [k, v] of Object.entries(merged)) if (v !== undefined && v !== "" && v !== 1 && !(k === "show" && v === "all")) p.set(k, String(v));
  return p.toString();
}

const escapeLike = (v: string) => v.replace(/[\\%_]/g, "\\$&");

/** Matches one whole tag inside the comma separated `tags` column, any capitals, with or without a space after commas. */
function hasTag(tag: string): SQL {
  const t = escapeLike(tag);
  return or(
    ilike(leads.tags, t),
    ilike(leads.tags, `${t},%`),
    ilike(leads.tags, `${t}, %`),
    ilike(leads.tags, `%,${t}`),
    ilike(leads.tags, `%, ${t}`),
    ilike(leads.tags, `%,${t},%`),
    ilike(leads.tags, `%, ${t},%`),
    ilike(leads.tags, `%,${t}, %`),
    ilike(leads.tags, `%, ${t}, %`),
  )!;
}

/** The WHERE part for these filters (shared by the page and the export). `me` is the viewer's id. Undefined means no filter. */
export function leadWhere(f: LeadFilters, me: string): SQL | undefined {
  const now = Date.now();
  const heldOrContacted = or(heldNow(now), contactedNow());
  const parts: (SQL | undefined)[] = [];
  if (f.tab === "open") parts.push(openNow(now));
  if (f.tab === "held") parts.push(heldNow(now));
  if (f.tab === "contacted") parts.push(contactedNow());
  if (f.tab === "mine") parts.push(and(eq(leads.heldBy, me), heldOrContacted));
  if (f.q) {
    const like = `%${escapeLike(f.q)}%`;
    parts.push(or(ilike(leads.email, like), ilike(leads.name, like), ilike(leads.company, like)));
  }
  if (f.company) parts.push(eq(leads.company, f.company));
  if (f.industry) parts.push(eq(leads.industry, f.industry));
  if (f.country) parts.push(eq(leads.country, f.country));
  if (f.source) parts.push(eq(leads.source, f.source));
  if (f.tag) parts.push(hasTag(f.tag));
  if (f.by) parts.push(and(eq(leads.heldBy, f.by), heldOrContacted));
  return and(...parts);
}

/* ---------- Action results (the actions live in src/app/lead-actions.ts and src/app/lead-import.ts) ---------- */

export type LeadFormState = {
  error?: string;
  field?: LeadField;
  values?: Partial<Record<LeadField, string>>;
  saved?: number;
};

export type ImportState = {
  error?: string;
  added?: number;
  duplicates?: number;
  /** Row numbers (1 = first row after the header) skipped for a bad or missing email. */
  skipped?: number[];
  done?: number;
};

/** Plain-words reason the lock refused a claim, shown in the Track pop-up. */
export function lockMessage(state: LeadState, who: string | null, when: Date | null): string {
  const name = who ?? "Someone";
  if (state === "contacted") return `${name} already contacted this lead${when ? ` on ${when.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : ""}.`;
  return `${name} is already emailing this lead. It frees up if they don't send it within ${LEAD_HOLD_DAYS} days.`;
}
