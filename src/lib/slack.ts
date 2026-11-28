/*
 * Slack morning reminder: the message and the posting (server only, no database here).
 * The app only ever posts to ONE channel, through a Slack "Incoming Webhook" link kept in SLACK_WEBHOOK_URL.
 */
import type { DueItem } from "@/lib/follow-up-time";

export const SLACK_ZONE = "Asia/Kolkata";
const MAX_LINES_PER_PERSON = 8;
const MAX_BLOCKS = 50;
const MAX_TEXT = 3000;

export type PersonDue = { name: string; items: DueItem[] };
export type SlackBlock = Record<string, unknown>;
export type SlackMessage = { blocks: SlackBlock[]; text: string };

export const slackIsSetUp = () => Boolean(process.env.SLACK_WEBHOOK_URL?.trim());

/** The app's public address, without a trailing slash (APP_URL, else the Vercel production address). */
export function appUrl(): string {
  const set = process.env.APP_URL?.trim().replace(/\/+$/, "");
  if (set) return set;
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim().replace(/\/+$/, "");
  return vercel ? `https://${vercel.replace(/^https?:\/\//, "")}` : "";
}

/** Slack treats & < > as special. */
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

const dayKey = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: SLACK_ZONE }).format(d);

/** "due today" / "2 days late", counted in India's days (the message goes out at 9:30 am there). */
export function dueWordsIndia(dueAt: string, now: Date): string {
  const days = Math.round((Date.parse(dayKey(new Date(dueAt))) - Date.parse(dayKey(now))) / 86_400_000);
  if (days >= 0) return "due today";
  return `${-days} ${days === -1 ? "day" : "days"} late`;
}

function lineFor(item: DueItem, base: string, now: Date): string {
  const who = item.name?.trim() ? `${item.name.trim()} (${item.email})` : item.email;
  const parts = [clip(esc(who), 90)];
  if (item.subject?.trim()) parts.push(clip(esc(item.subject.trim()), 80));
  parts.push(dueWordsIndia(item.dueAt, now));
  if (base) parts.push(`<${base}/emails/${item.id}|Open>`);
  return `• ${parts.join(" — ")}`;
}

/** The morning list as Slack blocks plus a plain-text fallback. Pure: same input, same output. */
export function buildMorningMessage(groups: PersonDue[], base: string, now: Date = new Date()): SlackMessage {
  const people = groups.filter((g) => g.items.length > 0);
  const when = new Intl.DateTimeFormat("en-GB", { timeZone: SLACK_ZONE, weekday: "long", day: "numeric", month: "long" }).format(now);
  const title = `Follow-ups for today · ${when}`;
  const total = people.reduce((n, g) => n + g.items.length, 0);

  const blocks: SlackBlock[] = [{ type: "header", text: { type: "plain_text", text: title, emoji: false } }];
  // Room for the header, the footer and one "and N more people" note.
  const room = MAX_BLOCKS - 3;
  const shown = people.slice(0, room);

  for (const g of shown) {
    const head = `*${esc(g.name)}* · ${g.items.length} due`;
    const lines = g.items.slice(0, MAX_LINES_PER_PERSON).map((i) => lineFor(i, base, now));
    const more = g.items.length - lines.length;
    if (more > 0) lines.push(`and ${more} more`);
    let body = [head, ...lines].join("\n");
    if (body.length > MAX_TEXT) {
      // Drop lines from the end until it fits.
      while (lines.length > 1 && [head, ...lines, "and more"].join("\n").length > MAX_TEXT) lines.pop();
      body = [head, ...lines, "and more"].join("\n");
      if (body.length > MAX_TEXT) body = clip(body, MAX_TEXT);
    }
    blocks.push({ type: "section", text: { type: "mrkdwn", text: body } });
  }
  if (people.length > shown.length) {
    blocks.push({ type: "section", text: { type: "mrkdwn", text: `and ${people.length - shown.length} more people` } });
  }
  blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: "Sent by Open Tracker. Change reminders on each email's page." }] });

  const text = `${title}: ${total} due across ${people.length} ${people.length === 1 ? "person" : "people"}`;
  return { blocks, text };
}

export type SlackResult = { ok: boolean; error?: string };

/** Post to the team channel. Never throws; the webhook address is never put in an error. */
export async function postToSlack(blocks: SlackBlock[], text: string): Promise<SlackResult> {
  const url = process.env.SLACK_WEBHOOK_URL?.trim();
  if (!url) return { ok: false, error: "Slack isn't set up yet" };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 10_000);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, blocks }),
      signal: ctl.signal,
    });
    if (res.ok) return { ok: true };
    const body = (await res.text().catch(() => "")).trim().slice(0, 120);
    return { ok: false, error: body || `Slack answered with ${res.status}` };
  } catch (err) {
    const timedOut = err instanceof Error && err.name === "AbortError";
    return { ok: false, error: timedOut ? "Slack took too long to answer" : "couldn't reach Slack" };
  } finally {
    clearTimeout(timer);
  }
}
