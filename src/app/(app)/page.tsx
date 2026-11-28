import { and, count, desc, eq, gte, ilike, inArray, isNotNull, or, sql } from "drizzle-orm";
import Link from "next/link";
import { TrackButton } from "@/components/TrackEmail";
import { getGameState } from "@/components/game/state";
import { Hero } from "@/components/home/Hero";
import { PointMark } from "@/components/home/PointMark";
import { Prizes } from "@/components/home/Prizes";
import { SideColumn } from "@/components/home/SideColumn";
import { StatTiles } from "@/components/home/StatTiles";
import { WeekChart } from "@/components/home/WeekChart";
import { loadHomeWeek } from "@/components/home/data";
import { CountMark } from "@/components/results/CountMark";
import { ResultsEmpty } from "@/components/results/ResultsEmpty";
import { TimeZoneNote, When } from "@/components/When";
import { Notice, PeoplePicker } from "@/components/ui";
import { ChipTabs } from "@/components/touch/ChipTabs";
import { RowStatus, SeenInit } from "@/components/touch/SeenOpens";
import { getDb } from "@/db";
import { loadDue, loadOnTimeFollowUps } from "@/lib/follow-ups";
import { ordinal } from "@/lib/follow-up-time";
import { emails, users, type Status } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { STATUS_LABEL, iso, percent } from "@/lib/format";
import { emailPointsNote, howLong, pointsForEmail } from "@/lib/game";

type SP = Promise<Record<string, string | string[] | undefined>>;

const FILTERS = [
  { key: "all", label: "All" },
  { key: "opened", label: "Opened" },
  { key: "maybe", label: "Maybe" },
  { key: "waiting", label: "Not opened" },
  { key: "draft", label: "Not sent yet" },
] as const;
type FilterKey = (typeof FILTERS)[number]["key"];

/** The list shows at most this many emails, newest first. */
const LIMIT = 300;

const FILTER_STATUSES: Record<FilterKey, Status[] | undefined> = {
  all: undefined,
  opened: ["opened", "clicked"],
  maybe: ["maybe"],
  waiting: ["sent"],
  draft: ["draft"],
};

/** Everyone who can have results (admin only). */
async function loadPeople() {
  const db = await getDb();
  return db
    .select({ id: users.id, name: users.name, role: users.role })
    .from(users)
    .where(isNotNull(users.passwordHash))
    .orderBy(sql`${users.role} = 'admin' desc`, users.name);
}

/** One person's totals, their last 30 days and their emails, fetched at the same time. */
async function loadResults(owner: string, filter: FilterKey, search: string) {
  const db = await getDb();
  const statuses = FILTER_STATUSES[filter];
  const like = `%${search.replace(/[\\%_]/g, "\\$&")}%`;

  const monthAgo = new Date(Date.now() - 30 * 86_400_000);

  const [byStatus, recent, rows] = await Promise.all([
    db.select({ status: emails.status, n: count() }).from(emails).where(eq(emails.ownerId, owner)).groupBy(emails.status),
    // The last 30 days, for the chart and the "typical time to open".
    db
      .select({ sentAt: emails.sentAt, firstOpenAt: emails.firstOpenAt })
      .from(emails)
      .where(and(eq(emails.ownerId, owner), gte(emails.sentAt, monthAgo))),
    db
      .select({
        id: emails.id,
        recipientEmail: emails.recipientEmail,
        recipientName: emails.recipientName,
        label: emails.label,
        status: emails.status,
        sentAt: emails.sentAt,
        firstOpenAt: emails.firstOpenAt,
        openCount: emails.openCount,
        clickCount: emails.clickCount,
        step: emails.step,
      })
      .from(emails)
      .where(
        and(
          eq(emails.ownerId, owner),
          statuses && inArray(emails.status, statuses),
          search ? or(ilike(emails.recipientEmail, like), ilike(emails.recipientName, like), ilike(emails.label, like), ilike(emails.notes, like)) : undefined,
        ),
      )
      .orderBy(desc(sql`coalesce(${emails.sentAt}, ${emails.createdAt})`))
      .limit(LIMIT),
  ]);

  const n = (s: Status) => byStatus.find((r) => r.status === s)?.n ?? 0;
  const total = byStatus.reduce((sum, r) => sum + r.n, 0);
  const totals = {
    total,
    openedOnly: n("opened"),
    drafts: n("draft"),
    sent: total - n("draft"),
    opened: n("opened") + n("clicked"),
    clicked: n("clicked"),
    maybe: n("maybe"),
    waiting: n("sent"),
  };
  const waits = recent
    .filter((r) => r.sentAt && r.firstOpenAt)
    .map((r) => r.firstOpenAt!.getTime() - r.sentAt!.getTime())
    .filter((ms) => ms >= 0)
    .sort((a, b) => a - b);
  const trend = {
    sent: recent.map((r) => r.sentAt!.toISOString()),
    opened: recent.filter((r) => r.firstOpenAt).map((r) => r.sentAt!.toISOString()),
    typicalWait: waits.length ? waits[Math.floor((waits.length - 1) / 2)] : null,
    openedCount: waits.length,
  };
  return { totals, rows, trend };
}

export default async function ResultsPage({ searchParams }: { searchParams: SP }) {
  const me = await requireUser();
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");

  const isAdmin = me.role === "admin";
  const requested = isAdmin && str("user") !== me.id ? str("user") : "";
  const filter = (FILTERS.find((f) => f.key === str("show"))?.key ?? "all") as FilterKey;
  const search = str("q").slice(0, 100);

  // The list of people and the results load together. If an admin asks for someone who
  // isn't on the team, fall back to their own results.
  // A person's own game (points, level) and the team's week load alongside, only on their own results.
  const loadOwn = async () => {
    const db = await getDb();
    return Promise.all([getGameState(me.id), loadHomeWeek(me.id), loadDue(db, me.id), loadOnTimeFollowUps(db, me.id)]);
  };
  const [people, first, ownData] = await Promise.all([
    isAdmin ? loadPeople() : Promise.resolve([]),
    loadResults(requested || me.id, filter, search),
    requested ? Promise.resolve(null) : loadOwn(),
  ]);
  const known = requested && people.some((p) => p.id === requested);
  const viewing = known ? requested : me.id;
  const { totals, rows, trend } = known || !requested ? first : await loadResults(me.id, filter, search);
  const viewingPerson = viewing === me.id ? me : people.find((p) => p.id === viewing)!;

  const counts: Record<FilterKey, number> = {
    all: totals.total,
    opened: totals.opened,
    maybe: totals.maybe,
    waiting: totals.waiting,
    draft: totals.drafts,
  };

  const href = (patch: Record<string, string>) => {
    const p = new URLSearchParams();
    const merged = { user: viewing === me.id ? "" : viewing, show: filter === "all" ? "" : filter, q: search, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    const s = p.toString();
    return s ? `/?${s}` : "/";
  };

  const viewingSelf = viewing === me.id;
  const own = viewingSelf ? (ownData ?? (await loadOwn())) : null;
  const firstName = viewingPerson.name.split(" ")[0];
  const narrowed = filter !== "all" || search !== "";
  const shown =
    rows.length >= LIMIT
      ? `Showing the latest ${LIMIT} emails`
      : narrowed
        ? `${rows.length} of ${totals.total} ${totals.total === 1 ? "email" : "emails"}`
        : `${rows.length} ${rows.length === 1 ? "email" : "emails"}`;

  return (
    <>
      {sp.welcome && <Notice kind="ok">You're all set. Your settings are saved, and you can change them anytime in Settings.</Notice>}
      {sp.deleted && <Notice kind="ok">The email was deleted.</Notice>}

      <div className="a-page h-home">
        <div className="a-col-main">
          {isAdmin && people.length > 1 && (
            <PeoplePicker
              people={people}
              meId={me.id}
              viewing={viewing}
              label="Choose whose results to see"
              hrefFor={(id) => href({ user: id === me.id ? "" : id, show: "", q: "" })}
            />
          )}

          {own ? (
            <Hero total={own[0].total} level={own[0].level} meId={me.id} />
          ) : (
            <header className="h-other">
              <h1 className="a-title a-title-xl">{firstName}&apos;s results</h1>
              <p>You&apos;re viewing {viewingPerson.name}&apos;s emails. They only see their own.</p>
            </header>
          )}

          <section className="a-section" aria-labelledby="stats-title">
            <h2 id="stats-title" className="a-title a-title-lg">
              Statistics
            </h2>
            <StatTiles
              self={viewingSelf}
              facts={own?.[0].facts}
              times={own?.[0].times}
              sent={totals.sent}
              sentMonth={trend.sent.length}
              openedPercent={percent(totals.opened, totals.sent)}
              openedOf={totals.sent ? `Opened, ${totals.opened} of ${totals.sent}` : "Opened"}
              clickedPercent={percent(totals.clicked, totals.sent)}
              typical={trend.typicalWait === null ? "—" : howLong(trend.typicalWait)}
              typicalNote={trend.openedCount ? "Last 30 days" : ""}
            />
          </section>

          {own && (
            <section className="a-section" aria-labelledby="week-title">
              <div className="a-section-head">
                <h2 id="week-title" className="a-title a-title-lg">
                  Points this week
                </h2>
                <Link href="/leaderboard" className="a-cap a-link">
                  Leaderboard
                </Link>
              </div>
              <WeekChart rows={own[1].rows} meId={me.id} />
            </section>
          )}

          {own && <Prizes facts={own[0].facts} times={own[0].times} />}

          <section className="a-section" aria-label="Emails">
            <div className="a-section-head">
              <h2 className="a-title a-title-lg">{viewingSelf ? "Your emails" : `${firstName}'s emails`}</h2>
            </div>
            <div className="h-toolbar">
              <ChipTabs
                className="h-tabs"
                label="Filter"
                current={filter}
                tabs={FILTERS.map((f) => ({ key: f.key, label: f.label, count: counts[f.key], href: href({ show: f.key === "all" ? "" : f.key }) }))}
              />
              <form className="a-search h-search" action="/" role="search">
                {viewing !== me.id && <input type="hidden" name="user" value={viewing} />}
                {filter !== "all" && <input type="hidden" name="show" value={filter} />}
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                  <circle cx="11" cy="11" r="6.5" />
                  <path d="M20 20l-4-4" />
                </svg>
                <input id="q" type="search" name="q" defaultValue={search} placeholder="Search people or subjects" aria-label="Search people or subjects" />
              </form>
            </div>

            {rows.length === 0 ? (
              <div className="a-card h-empty">
                {totals.total === 0 ? (
                  viewingSelf ? (
                    <ResultsEmpty title="No tracked emails yet" action={<TrackButton className="a-btn">Track your first email</TrackButton>}>
                      Write your email in Gmail as usual, then add a tracking picture here. It takes about ten seconds.
                    </ResultsEmpty>
                  ) : (
                    <ResultsEmpty title="Nothing tracked yet">{viewingPerson.name} hasn&apos;t tracked any emails yet.</ResultsEmpty>
                  )
                ) : (
                  <ResultsEmpty
                    title="Nothing matches"
                    action={
                      <Link href={href({ show: "", q: "" })} className="a-btn a-btn-ghost a-btn-sm">
                        Show all emails
                      </Link>
                    }
                  >
                    {search ? `No emails match \u201c${search}\u201d${filter !== "all" ? " with this filter" : ""}. Try other words or a different filter.` : "No emails with this status yet."}
                  </ResultsEmpty>
                )}
              </div>
            ) : (
              <div className="a-card h-mails">
                <ul className="a-list">
                  {rows.map((r) => (
                    <li key={r.id} className="h-mail-li">
                      <Link href={`/emails/${r.id}`} className="a-row h-mail">
                        <span className="a-row-main">
                          <span className="a-row-title" title={r.recipientName || r.recipientEmail}>
                            {r.recipientName || r.recipientEmail}
                            {r.step > 1 && <span className="fu-step-pill" title={`Follow-up number ${r.step - 1}`}>{ordinal(r.step)}</span>}
                          </span>
                          <span className="a-row-sub" title={r.label || r.recipientEmail}>
                            {[r.recipientName ? r.recipientEmail : null, r.label].filter(Boolean).join(" · ") || "No subject"}
                          </span>
                        </span>
                        <span className="h-mail-counts">
                          <CountMark kind="opens" n={r.openCount} />
                          <CountMark kind="clicks" n={r.clickCount} />
                        </span>
                        <RowStatus userId={me.id} id={r.id} status={r.status} label={STATUS_LABEL[r.status]} openCount={r.openCount} track={viewingSelf} />
                        <span className="h-mail-when">
                          <When at={iso(r.sentAt)} />
                        </span>
                        <span className="h-mail-pts" title={emailPointsNote(r.status)}>
                          <PointMark points={r.status === "draft" ? 0 : pointsForEmail(r.status)} />
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
                {viewingSelf && <SeenInit userId={me.id} rows={rows.map((r) => ({ id: r.id, o: r.openCount, c: r.clickCount }))} />}
                <div className="h-mails-foot">
                  <span>{shown}</span>
                  <TimeZoneNote className="h-zone" />
                </div>
              </div>
            )}
          </section>
        </div>

        {own && (
          <aside className="a-col-side" aria-label="Your game">
            <SideColumn
              meId={me.id}
              facts={own[0].facts}
              times={own[0].times}
              total={own[0].total}
              opened={totals.opened}
              rows={own[1].rows}
              openTimes={own[1].openTimes}
              leadTimes={own[1].leadTimes}
              followUps={own[2]}
              followUpTimes={own[3]}
            />
          </aside>
        )}
      </div>
    </>
  );
}
