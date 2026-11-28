import "@/app/styles/leads.css";
import { and, count, desc, eq, gte, isNotNull, or } from "drizzle-orm";
import Link from "next/link";
import { deleteAllLeads, deleteLead, unlockLead } from "@/app/lead-actions";
import { ConfirmButton } from "@/components/ConfirmButton";
import { TrackButton } from "@/components/TrackEmail";
import { AddLead } from "@/components/leads/AddLead";
import { EditLead } from "@/components/leads/EditLead";
import { FilterBar, type FilterChoice } from "@/components/leads/FilterBar";
import { ImportLeads } from "@/components/leads/ImportLeads";
import { ChipTabs } from "@/components/touch/ChipTabs";
import { HeldMark, HeldSeen } from "@/components/touch/HeldStamp";
import { getDb } from "@/db";
import { leads, users } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { loadDue } from "@/lib/follow-ups";
import { POINTS_CLICKED, POINTS_MAX, POINTS_OPENED, POINTS_SENT } from "@/lib/game";
import {
  LEADS_PAGE_SIZE,
  LEAD_FILTER_KEYS,
  LEAD_HOLD_MS,
  LEAD_TABS,
  leadFiltersQuery,
  leadWhere,
  readLeadFilters,
  leadState,
  contactedNow,
  heldNow,
  openNow,
  type LeadFilterKey,
  type LeadRow,
  type LeadState,
} from "@/lib/leads";

type SP = Promise<Record<string, string | string[] | undefined>>;

const FILTER_LABEL: Record<LeadFilterKey, string> = {
  company: "Company",
  industry: "Industry",
  country: "Country",
  source: "Source",
  tag: "Tag",
  by: "Teammate",
};
const DISTINCT_LIMIT = 200;
const WEEKLY_GOAL = 5;
const HUES = ["a-c-blue", "a-c-pink", "a-c-teal", "a-c-orange", "a-c-purple", "a-c-red", "a-c-green"];
const TAB_TITLE: Record<string, string> = { all: "All leads", open: "Open leads", held: "Leads being written to", contacted: "Contacted leads", mine: "Your leads" };

/** A steady colour for each lead, picked from its id so it never changes between visits. */
function hue(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return HUES[h % HUES.length];
}

/** Monday 00:00 (UTC) of this week. */
function weekStart(): Date {
  const n = new Date();
  const d = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()));
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d;
}

function leftMs(heldAt: Date | null): number {
  return heldAt ? heldAt.getTime() + LEAD_HOLD_MS - Date.now() : 0;
}

function span(ms: number): string {
  if (ms <= 0) return "less than an hour";
  const hours = Math.ceil(ms / 3_600_000);
  if (hours < 24) return `${hours} ${hours === 1 ? "hour" : "hours"}`;
  const days = Math.floor(hours / 24);
  const rest = hours - days * 24;
  const d = `${days} ${days === 1 ? "day" : "days"}`;
  return rest ? `${d} ${rest} h` : d;
}

function LockIcon() {
  return (
    <svg viewBox="0 0 30 34" width="16" height="18" aria-hidden="true">
      <rect x="3" y="14" width="24" height="18" rx="4" fill="currentColor" />
      <path d="M8 14V10a7 7 0 0 1 14 0v4" fill="none" stroke="currentColor" strokeWidth="4" />
    </svg>
  );
}

function Bolt() {
  return (
    <svg width="13" height="16" viewBox="0 0 18 22" aria-hidden="true">
      <path d="M11 1 2 13h6l-2 8 10-13h-6z" fill="var(--a-yellow)" />
    </svg>
  );
}

function Check() {
  return (
    <svg width="10" height="10" viewBox="0 0 14 14" aria-hidden="true">
      <path d="M2.5 7.5 5.5 10.5 11.5 3.5" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Chest({ done }: { done: boolean }) {
  return (
    <svg width="30" height="28" viewBox="0 0 26 24" aria-label={done ? "Goal reached" : "Goal not reached yet"} role="img">
      <rect x="1" y="7" width="24" height="16" rx="3" fill={done ? "var(--a-gold)" : "var(--a-silver)"} />
      <rect x="1" y="7" width="24" height="6" rx="3" fill={done ? "var(--a-gold-light)" : "var(--a-silver-light)"} />
      <rect x="11" y="11" width="4" height="6" rx="1" fill="#6b4a12" />
    </svg>
  );
}

async function distinct(col: typeof leads.company | typeof leads.industry | typeof leads.country | typeof leads.source) {
  const db = await getDb();
  const rows = await db.selectDistinct({ v: col }).from(leads).where(isNotNull(col)).orderBy(col).limit(DISTINCT_LIMIT);
  return rows.map((r) => r.v!).filter((v) => v.trim() !== "");
}

async function distinctTags() {
  const db = await getDb();
  const rows = await db.selectDistinct({ v: leads.tags }).from(leads).where(isNotNull(leads.tags)).limit(DISTINCT_LIMIT * 5);
  const seen = new Map<string, string>();
  for (const r of rows)
    for (const t of (r.v ?? "").split(",")) {
      const tag = t.trim();
      if (tag && !seen.has(tag.toLowerCase())) seen.set(tag.toLowerCase(), tag);
    }
  return [...seen.values()].sort((x, y) => x.localeCompare(y)).slice(0, DISTINCT_LIMIT);
}

export default async function LeadsPage({ searchParams }: { searchParams: SP }) {
  const me = await requireUser();
  const sp = await searchParams;
  const db = await getDb();
  const isAdmin = me.role === "admin";
  const f = readLeadFilters(sp);
  const where = leadWhere(f, me.id);
  const href = (patch: Parameters<typeof leadFiltersQuery>[1] = {}) => {
    const s = leadFiltersQuery(f, patch);
    return s ? `/leads?${s}` : "/leads";
  };

  const [nOpen, nHeld, nContacted, nMine, mineContacted, weekDone, myHeld, filtered, rawRows, companies, industries, countries, sources, tags, people, dueFollowUps] = await Promise.all([
    db.select({ n: count() }).from(leads).where(openNow()),
    db.select({ n: count() }).from(leads).where(heldNow()),
    db.select({ n: count() }).from(leads).where(contactedNow()),
    db.select({ n: count() }).from(leads).where(and(eq(leads.heldBy, me.id), or(heldNow(), contactedNow()))),
    db.select({ n: count() }).from(leads).where(and(eq(leads.heldBy, me.id), contactedNow())),
    db.select({ n: count() }).from(leads).where(and(eq(leads.heldBy, me.id), isNotNull(leads.contactedAt), gte(leads.contactedAt, weekStart()))),
    db
      .select({ id: leads.id, email: leads.email, name: leads.name, company: leads.company, title: leads.title, heldAt: leads.heldAt, emailId: leads.emailId })
      .from(leads)
      .where(and(eq(leads.heldBy, me.id), heldNow()))
      .orderBy(leads.heldAt)
      .limit(10),
    db.select({ n: count() }).from(leads).where(where),
    db
      .select({
        id: leads.id,
        email: leads.email,
        name: leads.name,
        company: leads.company,
        title: leads.title,
        phone: leads.phone,
        website: leads.website,
        city: leads.city,
        country: leads.country,
        industry: leads.industry,
        source: leads.source,
        tags: leads.tags,
        notes: leads.notes,
        createdAt: leads.createdAt,
        heldBy: leads.heldBy,
        heldByName: users.name,
        heldAt: leads.heldAt,
        contactedAt: leads.contactedAt,
        emailId: leads.emailId,
      })
      .from(leads)
      .leftJoin(users, eq(users.id, leads.heldBy))
      .where(where)
      .orderBy(desc(leads.createdAt))
      .limit(LEADS_PAGE_SIZE)
      .offset((f.page - 1) * LEADS_PAGE_SIZE),
    distinct(leads.company),
    distinct(leads.industry),
    distinct(leads.country),
    distinct(leads.source),
    distinctTags(),
    db.select({ id: users.id, name: users.name }).from(users).where(isNotNull(users.passwordHash)).orderBy(users.name),
    // Your own reminders that are due, so a lead you contacted can show "Follow-up due".
    loadDue(db, me.id, new Date(), 200),
  ]);
  const dueByAddress = new Map(dueFollowUps.map((d) => [d.email.toLowerCase(), d]));

  const rows: LeadRow[] = rawRows.map((r) => ({ ...r, state: leadState(r) }));
  const st = (s: LeadState) => (s === "open" ? nOpen : s === "held" ? nHeld : nContacted)[0]?.n ?? 0;
  const total = st("open") + st("held") + st("contacted");
  const counts: Record<string, number> = { all: total, open: st("open"), held: st("held"), contacted: st("contacted"), mine: nMine[0]?.n ?? 0 };
  const matching = filtered[0]?.n ?? 0;
  const contactedByMe = mineContacted[0]?.n ?? 0;
  const doneThisWeek = weekDone[0]?.n ?? 0;
  const goalPct = Math.min(100, Math.round((doneThisWeek / WEEKLY_GOAL) * 100));
  const goalMet = doneThisWeek >= WEEKLY_GOAL;

  const suggestions = { companies, industries, countries, sources, tags };
  const opts = (xs: string[]) => xs.map((v) => ({ value: v, label: v }));
  const choices: FilterChoice[] = [
    { key: "company", label: "Company", value: f.company ?? "", options: opts(companies) },
    { key: "industry", label: "Industry", value: f.industry ?? "", options: opts(industries) },
    { key: "country", label: "Country", value: f.country ?? "", options: opts(countries) },
    { key: "source", label: "Source", value: f.source ?? "", options: opts(sources) },
    { key: "tag", label: "Tag", value: f.tag ?? "", options: opts(tags) },
    { key: "by", label: "Teammate", value: f.by ?? "", options: people.map((p) => ({ value: p.id, label: p.id === me.id ? "You" : p.name })) },
  ];
  const chips = LEAD_FILTER_KEYS.filter((k) => f[k]).map((k) => ({
    key: k,
    text: `${FILTER_LABEL[k]}: ${k === "by" ? (people.find((p) => p.id === f[k])?.name ?? "Unknown") : f[k]}`,
  }));
  const narrowed = chips.length > 0 || f.q !== "" || f.tab !== "all";
  const from = (f.page - 1) * LEADS_PAGE_SIZE + 1;
  const to = Math.min(f.page * LEADS_PAGE_SIZE, matching);
  const exportQuery = leadFiltersQuery({ ...f, page: 1 });
  const clearAll = { show: "", q: "", page: "", ...Object.fromEntries(LEAD_FILTER_KEYS.map((k) => [k, ""])) };
  const nf = (n: number) => n.toLocaleString("en-GB");
  const tabLink = (key: string) => href({ show: key === "all" ? "" : key, page: "" });

  const tabs = (
    <ChipTabs
      className="lq-tabs"
      label="Show leads"
      current={f.tab}
      tabs={LEAD_TABS.map((t) => ({ key: t.key, label: t.label, count: counts[t.key], href: tabLink(t.key) }))}
    />
  );

  return (
    <div className="a-page lq">
      <div className="a-col-main">
        {typeof sp.error === "string" && (
          <p className="lq-error" role="alert">
            {sp.error}
          </p>
        )}

        <section className="a-block a-c-green lq-hero" aria-label="Lead quests">
          <div className="lq-hero-top">
            <div className="lq-hero-text">
              <span className="a-cap lq-pill">{nf(st("open"))} open {st("open") === 1 ? "quest" : "quests"}</span>
              <h1 className="a-title a-title-xl">Lead quests</h1>
              <p>Pick a lead and press Email. It&apos;s yours for 2 days, so nobody else on the team emails them.</p>
            </div>
            <svg className="lq-hero-art" width="74" height="66" viewBox="0 0 74 66" aria-hidden="true">
              <rect x="4" y="12" width="66" height="48" rx="8" fill="#ffffff" />
              <path d="M6 16 37 38 68 16" fill="none" stroke="#2fa65a" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="62" cy="12" r="10" fill="#f5c000" />
              <path d="M62 7v10M57 12h10" stroke="#8a5a00" strokeWidth="3" strokeLinecap="round" />
            </svg>
          </div>
          <div className="a-card lq-goal">
            <span className="lq-goal-title">Contact {WEEKLY_GOAL} leads this week</span>
            <div className="lq-goal-line">
              <div className="a-bar" role="progressbar" aria-valuemin={0} aria-valuemax={WEEKLY_GOAL} aria-valuenow={Math.min(doneThisWeek, WEEKLY_GOAL)} aria-label="Leads contacted this week" style={{ flex: 1, ["--a-fill" as string]: "var(--a-green)" }}>
                <span className="a-bar-fill" style={{ width: `${goalPct}%` }} />
                <span className="a-bar-text" style={{ color: goalPct >= 50 ? "#fff" : undefined }}>
                  {Math.min(doneThisWeek, WEEKLY_GOAL)} / {WEEKLY_GOAL}
                </span>
              </div>
              <Chest done={goalMet} />
            </div>
          </div>
        </section>

        {myHeld.length > 0 && (
          <section className="a-section" aria-label="Your quest in progress">
            <div className="a-section-head">
              <h2 className="a-title a-title-lg">{myHeld.length === 1 ? "Your quest in progress" : "Your quests in progress"}</h2>
            </div>
            {myHeld.map((h) => (
              <div className="a-card lq-quest" key={h.id}>
                <span className={`a-avatar ${hue(h.id)}`} aria-hidden="true">
                  {(h.name || h.email).trim()[0]?.toUpperCase() ?? "?"}
                </span>
                <div className="lq-quest-main">
                  <span className="a-row-title">
                    {h.name || h.email}
                    {(h.title || h.company) && <span className="lq-quest-sub"> · {[h.title, h.company].filter(Boolean).join(", ")}</span>}
                  </span>
                  <ol className="lq-steps">
                    <li className="lq-done">
                      <span className="lq-dot">
                        <Check />
                      </span>
                      Picked
                    </li>
                    <li className="lq-line" aria-hidden="true" />
                    <li className="lq-now" aria-current="step">
                      <span className="lq-dot" />
                      Send it
                    </li>
                    <li className="lq-line" aria-hidden="true" />
                    <li>
                      <span className="lq-dot" />
                      Opened
                    </li>
                  </ol>
                  <span className="a-cap lq-left">{span(leftMs(h.heldAt))} left</span>
                </div>
                {h.emailId && (
                  <Link href={`/emails/${h.emailId}`} className="a-btn a-c-orange">
                    Finish draft
                  </Link>
                )}
              </div>
            ))}
          </section>
        )}

        <section className="a-section" aria-label="Leads">
          <div className="a-section-head lq-list-head">
            <h2 className="a-title a-title-lg">{TAB_TITLE[f.tab] ?? "Leads"}</h2>
            <form className="a-search lq-search" action="/leads" role="search">
              {f.tab !== "all" && <input type="hidden" name="show" value={f.tab} />}
              {LEAD_FILTER_KEYS.filter((k) => f[k]).map((k) => (
                <input key={k} type="hidden" name={k} value={f[k]} />
              ))}
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                <circle cx="11" cy="11" r="6.5" />
                <path d="M20 20l-4-4" />
              </svg>
              <input type="search" name="q" defaultValue={f.q} placeholder="Search leads" aria-label="Search leads by name, email or company" />
            </form>
          </div>
          {tabs}

          {rows.length === 0 ? (
            <div className="a-card lq-empty">
              {total === 0 ? (
                <>
                  <h3 className="a-title a-title-md">No leads yet</h3>
                  <p>Import a CSV or add one by hand.</p>
                  <div className="lq-empty-acts">
                    <ImportLeads className="a-btn-ghost" />
                    <AddLead className="a-btn a-c-green" suggestions={suggestions} />
                  </div>
                </>
              ) : (
                <>
                  <h3 className="a-title a-title-md">Nothing matches</h3>
                  <p>No leads fit what you picked. Try other words or take a filter off.</p>
                  <div className="lq-empty-acts">
                    <Link href="/leads" className="a-btn a-btn-ghost">
                      Show all leads
                    </Link>
                  </div>
                </>
              )}
            </div>
          ) : (
            <>
              <div className="a-card lq-list">
                <div className="a-list">
                  {rows.map((r) => {
                    const mine = r.heldBy === me.id;
                    const who = mine ? "You" : (r.heldByName ?? "A teammate");
                    const canSee = r.emailId && (mine || isAdmin);
                    const locked = r.state !== "open" && !(r.state === "held" && mine) && !(r.state === "contacted" && mine && dueByAddress.has(r.email.toLowerCase()));
                    const label = r.name || r.email;
                    const sub = [r.title, r.company, r.country].filter(Boolean).join(" · ");
                    const tagList = (r.tags ?? "").split(",").map((t) => t.trim()).filter(Boolean);
                    return (
                      <div key={r.id} className={`a-row lq-row${locked ? " a-muted" : ""}`}>
                        <span className={`a-avatar ${hue(r.id)}`} aria-hidden="true">
                          {label.trim()[0]?.toUpperCase() ?? "?"}
                        </span>
                        <div className="a-row-main lq-main">
                          <span className="a-row-title" title={label}>
                            {label}
                          </span>
                          <span className="a-row-sub" title={sub || r.email}>
                            {sub || (r.name ? r.email : "")}
                          </span>
                          {tagList.length > 0 && (
                            <span className="lq-tags">
                              {tagList.slice(0, 4).map((t) => (
                                <span className="lq-tag" key={t}>
                                  {t}
                                </span>
                              ))}
                              {tagList.length > 4 && <span className="lq-tag">+{tagList.length - 4}</span>}
                            </span>
                          )}
                        </div>
                        <div className="lq-acts">
                          {r.state === "open" && (
                            <span className="lq-pts" title={`${POINTS_SENT} for sending, up to ${POINTS_MAX} if it is opened and clicked`}>
                              <Bolt />
                              up to +{POINTS_MAX}
                            </span>
                          )}
                          {r.state === "open" && (
                            <TrackButton lead={{ id: r.id, email: r.email, name: r.name ?? null, company: r.company ?? null }} className="a-btn a-btn-sm">
                              Email
                            </TrackButton>
                          )}
                          {r.state === "held" && mine && (
                            <>
                              <HeldMark userId={me.id} id={r.id} />
                              <span className="lq-pts lq-pts-orange">{span(leftMs(r.heldAt))} left</span>
                              {r.emailId && (
                                <Link href={`/emails/${r.emailId}`} className="a-btn a-btn-sm a-c-orange">
                                  Finish draft
                                </Link>
                              )}
                            </>
                          )}
                          {r.state === "held" && !mine && (
                            <span className="lq-lock">
                              <LockIcon />
                              {who} has this · frees in {span(leftMs(r.heldAt))}
                            </span>
                          )}
                          {r.state === "contacted" && mine && dueByAddress.has(r.email.toLowerCase()) && (
                            <>
                              <span className="lq-pts lq-pts-orange">Follow-up due</span>
                              <TrackButton
                                className="a-btn a-btn-sm"
                                followUp={{
                                  parentId: dueByAddress.get(r.email.toLowerCase())!.id,
                                  recipient: r.email,
                                  step: dueByAddress.get(r.email.toLowerCase())!.step + 1,
                                  name: (r.name ?? "").split(" ")[0] || r.email,
                                  subject: dueByAddress.get(r.email.toLowerCase())!.subject,
                                }}
                              >
                                Follow up
                              </TrackButton>
                            </>
                          )}
                          {r.state === "contacted" && !(mine && dueByAddress.has(r.email.toLowerCase())) && (
                            <span className="lq-lock">
                              <LockIcon />
                              Contacted by {who === "You" ? "you" : who}
                            </span>
                          )}
                          {r.state === "contacted" && canSee && (
                            <Link href={`/emails/${r.emailId}`} className="a-btn a-btn-sm a-btn-ghost">
                              See email
                            </Link>
                          )}
                          {r.state === "contacted" && isAdmin && (
                            <form action={unlockLead.bind(null, r.id)}>
                              <ConfirmButton label="Unlock" confirmLabel="Click again to unlock" pendingText="Unlocking…" className="lq-quiet a-cap" />
                            </form>
                          )}
                          {r.state === "open" && isAdmin && (
                            <form action={deleteLead.bind(null, r.id)}>
                              <ConfirmButton label="Delete" confirmLabel="Click again to delete" pendingText="Deleting…" className="lq-quiet lq-del a-cap" />
                            </form>
                          )}
                          <EditLead
                            id={r.id}
                            label={label}
                            suggestions={suggestions}
                            open={r.state === "open"}
                            details={{
                              email: r.email,
                              name: r.name,
                              company: r.company,
                              title: r.title,
                              phone: r.phone,
                              website: r.website,
                              city: r.city,
                              country: r.country,
                              industry: r.industry,
                              source: r.source,
                              tags: r.tags,
                              notes: r.notes,
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
                <HeldSeen userId={me.id} ids={[...new Set([...myHeld.map((h) => h.id), ...rows.filter((r) => r.state === "held" && r.heldBy === me.id).map((r) => r.id)])]} />
              </div>
              <div className="lq-foot">
                <span className="a-muted-text">
                  {narrowed ? `Showing ${nf(from)}–${nf(to)} of ${nf(matching)} (${nf(total)} in all)` : `Showing ${nf(from)}–${nf(to)} of ${nf(matching)}`}
                </span>
                <span className="lq-pager">
                  {f.page > 1 && (
                    <Link href={href({ page: f.page - 1 })} className="a-btn a-btn-ghost a-btn-sm">
                      Previous
                    </Link>
                  )}
                  {to < matching && (
                    <Link href={href({ page: f.page + 1 })} className="a-btn a-btn-ghost a-btn-sm">
                      Show more
                    </Link>
                  )}
                </span>
              </div>
            </>
          )}
        </section>
      </div>

      <aside className="a-col-side" aria-label="Lead tools">
        <div className="lq-top">
          <ImportLeads className="a-btn-ghost" />
          <AddLead className="a-btn a-c-green" suggestions={suggestions} />
        </div>
        {isAdmin && (
          <div className="lq-top">
            <a className="a-btn a-btn-ghost" href={`/leads/export${exportQuery ? `?${exportQuery}` : ""}`}>
              Export CSV
            </a>
            {total > 0 && (
              <form action={deleteAllLeads}>
                <ConfirmButton
                  label="Delete all"
                  confirmLabel={`Sure? Delete all ${nf(total)}`}
                  pendingText="Deleting…"
                  className="a-btn a-btn-ghost lead-delete-all"
                />
              </form>
            )}
          </div>
        )}

        <section className="a-card a-card-pad lq-card" aria-label="Filters">
          <h3 className="a-title a-title-md">Filters</h3>
          {total > 0 && (
            <>
              {chips.length > 0 && (
                <div className="lq-chips">
                  {chips.map((c) => (
                    <span className="a-chip lq-fchip" key={c.key}>
                      {c.text}
                      <Link href={href({ [c.key]: "", page: "" })} className="a-chip-x lq-x" aria-label={`Remove ${c.text}`}>
                        ×
                      </Link>
                    </span>
                  ))}
                  <Link href={href(clearAll)} className="a-link a-cap lq-clear">
                    Clear all
                  </Link>
                </div>
              )}
              <FilterBar show={f.tab === "all" ? "" : f.tab} q={f.q} choices={choices} />
            </>
          )}
        </section>

        <section className="a-card a-card-pad lq-card" aria-label="How a quest pays">
          <h3 className="a-title a-title-md">How a quest pays</h3>
          {[
            { n: 1, label: "You send the email", pts: POINTS_SENT, c: "a-c-blue" },
            { n: 2, label: "They open it", pts: POINTS_OPENED, c: "a-c-green" },
            { n: 3, label: "They click a link", pts: POINTS_CLICKED, c: "a-c-pink" },
          ].map((p) => (
            <div className="lq-pay" key={p.n}>
              <span className={`a-badge ${p.c}`} aria-hidden="true">
                {p.n}
              </span>
              <span className="lq-pay-label">{p.label}</span>
              <b className="lq-pay-pts">+{p.pts}</b>
            </div>
          ))}
        </section>

        <div className="a-tiles lq-stats" role="group" aria-label="Lead totals">
          <div className="a-tile">
            <div>
              <span className="a-num">{nf(st("open"))}</span>
              <span className="a-tile-label">Open</span>
            </div>
          </div>
          <div className="a-tile">
            <div>
              <span className="a-num">{nf(st("held"))}</span>
              <span className="a-tile-label">Held</span>
            </div>
          </div>
          <div className="a-tile">
            <div>
              <span className="a-num">{nf(st("contacted"))}</span>
              <span className="a-tile-label">Contacted</span>
            </div>
          </div>
          <div className="a-tile">
            <div>
              <span className="a-num">{nf(contactedByMe)}</span>
              <span className="a-tile-label">Yours</span>
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
