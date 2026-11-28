import Link from "next/link";
import { and, eq, isNotNull } from "drizzle-orm";
import { Shields } from "@/components/board/Shields";
import { pct } from "@/components/charts";
import { GameData, LeaderBody, StreakLeader, type ServerFacts } from "@/components/game/GameData";
import { LeaguesCard } from "@/components/league/LeaguesCard";
import { HowPoints } from "@/components/game/HowPoints";
import { RaceChart } from "@/components/game/RaceChart";
import { Ranking, type RankRow } from "@/components/game/Ranking";
import { getDb } from "@/db";
import { emails, users } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { HUES, hueFor } from "@/lib/board";
import { POINTS_OPENED, POINTS_SENT, howLong, levelFor, median, movement, points, pointsForEmail, rank, type EmailOutcome } from "@/lib/game";

type SP = Promise<Record<string, string | string[] | undefined>>;

const DAY = 86_400_000;
const PERIODS = [
  { key: "7", days: 7, label: "Last 7 days", race: "This week's race", short: "Week" },
  { key: "30", days: 30, label: "Last 30 days", race: "This month's race", short: "Month" },
  { key: "all", days: null, label: "All time", race: "The all-time race", short: "All time" },
] as const;
/** Best open rate only counts people who sent at least this many emails in the period. */
const MIN_SENT_FOR_RATE = 5;
/** Fastest to be opened only counts people with at least this many opened emails in the period. */
const MIN_OPENED_FOR_SPEED = 3;

type Totals = {
  owner: string;
  sent: number;
  opened: number;
  clicked: number;
  linkClicks: number;
  typicalWait: number | null;
  timedOpens: number;
  beforeSent: number;
  beforeOpened: number;
  beforeClicked: number;
  sent30: number;
  opened30: number;
  allSent: number;
  allOpened: number;
  allClicked: number;
  allLinkClicks: number;
  fastest: number | null;
  mostOpens: number;
};

/**
 * Everyone's numbers, one row per person: this period, the period before (for who moved up or down),
 * the last 30 days and all time. One plain Drizzle query for the sent emails (dates and counts only, never
 * recipients or contents); the adding up happens here.
 */
async function loadTotals(since: Date, before: Date, now: number): Promise<{ totals: Totals[]; recent: { owner: string; at: Date; status: EmailOutcome }[] }> {
  const db = await getDb();
  const rows = await db
    .select({
      owner: emails.ownerId,
      sentAt: emails.sentAt,
      firstOpenAt: emails.firstOpenAt,
      status: emails.status,
      clickCount: emails.clickCount,
      openCount: emails.openCount,
    })
    .from(emails)
    .where(isNotNull(emails.sentAt))
    .limit(100000);

  const since30 = now - 30 * DAY;
  const since90 = now - 90 * DAY;
  const by = new Map<string, Totals>();
  const waits = new Map<string, number[]>();
  const recent: { owner: string; at: Date; status: EmailOutcome }[] = [];
  for (const e of rows) {
    if (!e.sentAt) continue;
    const t =
      by.get(e.owner) ??
      ({ owner: e.owner, sent: 0, opened: 0, clicked: 0, linkClicks: 0, typicalWait: null, timedOpens: 0, beforeSent: 0, beforeOpened: 0, beforeClicked: 0, sent30: 0, opened30: 0, allSent: 0, allOpened: 0, allClicked: 0, allLinkClicks: 0, fastest: null, mostOpens: 0 } satisfies Totals);
    by.set(e.owner, t);
    const at = e.sentAt.getTime();
    const opened = e.status === "opened" || e.status === "clicked";
    const clicked = e.status === "clicked";
    const wait = opened && e.firstOpenAt && e.firstOpenAt.getTime() >= at ? (e.firstOpenAt.getTime() - at) / 1000 : null;
    t.allSent++;
    if (opened) t.allOpened++;
    if (clicked) t.allClicked++;
    t.allLinkClicks += e.clickCount;
    t.mostOpens = Math.max(t.mostOpens, e.openCount);
    if (wait !== null) t.fastest = t.fastest === null ? wait : Math.min(t.fastest, wait);
    if (at >= since30) {
      t.sent30++;
      if (opened) t.opened30++;
    }
    if (at >= since.getTime()) {
      t.sent++;
      if (opened) t.opened++;
      if (clicked) t.clicked++;
      t.linkClicks += e.clickCount;
      if (wait !== null) {
        t.timedOpens++;
        (waits.get(e.owner) ?? waits.set(e.owner, []).get(e.owner)!).push(wait);
      }
    } else if (at >= before.getTime()) {
      t.beforeSent++;
      if (opened) t.beforeOpened++;
      if (clicked) t.beforeClicked++;
    }
    if (at >= since90) recent.push({ owner: e.owner, at: e.sentAt, status: e.status });
  }
  for (const t of by.values()) t.typicalWait = median(waits.get(t.owner) ?? []);
  return { totals: [...by.values()], recent };
}

export default async function LeaderboardPage({ searchParams }: { searchParams: SP }) {
  const me = await requireUser();
  const sp = await searchParams;
  const period = PERIODS.find((p) => p.key === sp.period) ?? PERIODS[1];
  const now = Date.now();
  const since = period.days ? new Date(now - period.days * DAY) : new Date(0);
  const before = period.days ? new Date(now - 2 * period.days * DAY) : new Date(0);

  const db = await getDb();
  const [people, { totals, recent }] = await Promise.all([
    // Only people who have joined and are not paused are on the board. Sorted by name, so colours stay put.
    db
      .select({ id: users.id, name: users.name, role: users.role })
      .from(users)
      .where(and(isNotNull(users.passwordHash), eq(users.active, true)))
      .orderBy(users.name)
      .limit(200),
    loadTotals(since, before, now),
  ]);

  const byOwner = new Map(totals.map((t) => [t.owner, t]));
  const zero = {
    sent: 0,
    opened: 0,
    clicked: 0,
    linkClicks: 0,
    typicalWait: null,
    timedOpens: 0,
    beforeSent: 0,
    beforeOpened: 0,
    beforeClicked: 0,
    sent30: 0,
    opened30: 0,
    allSent: 0,
    allOpened: 0,
    allClicked: 0,
    allLinkClicks: 0,
    fastest: null,
    mostOpens: 0,
  };
  const base = people.map((p) => {
    const t = byOwner.get(p.id) ?? { owner: p.id, ...zero };
    return {
      ...t,
      id: p.id,
      name: p.name,
      admin: p.role === "admin",
      points: points(t),
      beforePoints: points({
        sent: t.beforeSent,
        opened: t.beforeOpened,
        clicked: t.beforeClicked,
      }),
      allPoints: points({
        sent: t.allSent,
        opened: t.allOpened,
        clicked: t.allClicked,
      }),
    };
  });

  const ranked = rank(base);
  const beforeRank = new Map(rank(base.map((b) => ({ id: b.id, name: b.name, points: b.beforePoints }))).map((r) => [r.id, r]));
  const hue = new Map(people.map((p, i) => [p.id, hueFor(i)]));
  const rows: RankRow[] = ranked.map((r) => {
    const was = beforeRank.get(r.id)!;
    return {
      id: r.id,
      name: r.name,
      hue: hue.get(r.id)!,
      position: r.position,
      points: r.points,
      sent: r.sent,
      opened: r.opened,
      level: levelFor(r.allPoints).level,
      move: movement(r.position, was.points > 0 ? was.position : null, r.points),
    };
  });

  const mine = ranked.find((r) => r.id === me.id);
  const first = (name: string) => name.split(" ")[0];

  // The "to pass" card: the gap to the person just above, worked out from the real point values.
  const perOpened = POINTS_SENT + POINTS_OPENED;
  const above = mine ? ranked.filter((r) => r.points > mine.points).at(-1) : undefined;
  const below = mine ? ranked.find((r) => r.points < mine.points && r.points > 0) : undefined;
  const levelWith = mine ? ranked.some((r) => r.id !== me.id && r.points === mine.points) : false;
  const need = above && mine ? above.points - mine.points + 1 : 0;
  const passTitle = above ? `To pass ${first(above.name)}` : "Your place";
  let passText: string;
  if (!mine || mine.points === 0) passText = "Send a tracked email to get on the board.";
  else if (above) passText = `You need ${need} more ${need === 1 ? "point" : "points"}. That's about ${Math.ceil(need / perOpened)} opened ${Math.ceil(need / perOpened) === 1 ? "email" : "emails"}.`;
  else if (levelWith) passText = "You're level with the leader. One more point puts you in front.";
  else if (below) passText = `You're in front. Keep it up: ${mine.points - below.points} ${mine.points - below.points === 1 ? "point" : "points"} ahead of ${first(below.name)}.`;
  else passText = "You're in front. Keep it up.";

  // The leaders strip. Everyone tied at the top is named.
  const leadersOf = <T,>(list: T[], value: (t: T) => number, low = false) => {
    if (!list.length) return [] as T[];
    const best = low ? Math.min(...list.map(value)) : Math.max(...list.map(value));
    return list.filter((t) => value(t) === best);
  };
  const rateLeaders = leadersOf(base.filter((b) => b.sent >= MIN_SENT_FOR_RATE), (b) => b.opened / b.sent);
  const clickLeaders = leadersOf(base.filter((b) => b.linkClicks > 0), (b) => b.linkClicks);
  const speedLeaders = leadersOf(base.filter((b) => b.timedOpens >= MIN_OPENED_FOR_SPEED && b.typicalWait !== null), (b) => b.typicalWait!, true);
  const person = (b: { id: string; name: string; admin: boolean }) => ({ id: b.id, name: b.name, admin: b.admin });

  // For the browser: facts behind the streaks, and send times for the streaks and the race.
  const facts: Record<string, ServerFacts> = Object.fromEntries(
    base.map((b) => [
      b.id,
      {
        sent: b.allSent,
        opened: b.allOpened,
        linkClicks: b.allLinkClicks,
        fastestOpenMs: b.fastest === null ? null : b.fastest * 1000,
        mostOpens: b.mostOpens,
        sent30: b.sent30,
        opened30: b.opened30,
      },
    ]),
  );
  const times: Record<string, string[]> = Object.fromEntries(people.map((p) => [p.id, [] as string[]]));
  const race: { o: string; at: string; p: number }[] = [];
  for (const e of recent) {
    if (!times[e.owner]) continue;
    const at = e.at.toISOString();
    times[e.owner].push(at);
    if (e.at.getTime() >= now - 30 * DAY) race.push({ o: e.owner, at, p: pointsForEmail(e.status) });
  }
  const gamePeople = people.map((p) => ({ id: p.id, name: p.name, admin: p.role === "admin" }));
  const racePeople = people.map((p, i) => ({ id: p.id, name: p.name, color: `var(--a-${HUES[i % HUES.length]})` }));
  const span = period.days ?? 90;
  const anyPoints = ranked.some((r) => r.points > 0);

  return (
    <GameData people={gamePeople} facts={facts} times={times} span={span}>
      <div className="a-page lb-page">
        <div className="a-col-main">
          <header className="lb-head">
            <Shields periods={PERIODS.map((p) => ({ key: p.key, label: p.short, href: p.key === "30" ? "/leaderboard" : `/leaderboard?period=${p.key}` }))} current={period.key} />
            <h1 className="a-title a-title-xl">{period.race}</h1>
            <p className="lb-line">Top 3 get a medal</p>
            <span className="a-cap lb-days">{period.days ? `Counting the last ${period.days} days` : "Counting everything so far"}</span>
          </header>
          <div className="lb-rule" aria-hidden="true" />
          <Ranking rows={rows} meId={me.id} showMoves={period.days !== null} anyPoints={anyPoints} periodLabel={period.label} alone={people.length <= 1} />

          <section className="a-card lb-leaders-card" aria-labelledby="leaders-title">
            <div className="a-card-head lb-card-head">
              <h2 id="leaders-title" className="a-title a-title-md">Leaders</h2>
              <span className="a-cap a-muted-text">{period.label}</span>
            </div>
            <div className="game-leaders lb-leaders">
              <LeaderBody
                title="Best open rate"
                rule={`Counts people with at least ${MIN_SENT_FOR_RATE} emails sent`}
                who={rateLeaders.map(person)}
                meId={me.id}
                value={rateLeaders.length ? `${pct(rateLeaders[0].opened, rateLeaders[0].sent)} opened, at least ${MIN_SENT_FOR_RATE} sent` : undefined}
                none={`Nobody has sent ${MIN_SENT_FOR_RATE} emails yet.`}
              />
              <LeaderBody
                title="Most links clicked"
                rule="Clicks on links across all their emails"
                who={clickLeaders.map(person)}
                meId={me.id}
                value={clickLeaders.length ? `${clickLeaders[0].linkClicks} link ${clickLeaders[0].linkClicks === 1 ? "click" : "clicks"}` : undefined}
                none="No links clicked yet."
              />
              <LeaderBody
                title="Fastest to be opened"
                rule={`Typical time to the first open, at least ${MIN_OPENED_FOR_SPEED} opened`}
                who={speedLeaders.map(person)}
                meId={me.id}
                value={speedLeaders.length ? `${howLong(speedLeaders[0].typicalWait! * 1000)}, typically` : undefined}
                none={`Nobody has ${MIN_OPENED_FOR_SPEED} opened emails yet.`}
              />
              <StreakLeader people={gamePeople} meId={me.id} spanLabel={period.days ? `last ${period.days} days` : "last 90 days"} />
            </div>
          </section>

          <RaceChart people={racePeople} items={race} meId={me.id} />
        </div>

        <aside className="a-col-side">
          <HowPoints level={levelFor(mine?.allPoints ?? 0).level} />
          <LeaguesCard level={levelFor(mine?.allPoints ?? 0).level} />
          <section className="a-card a-card-pad lb-pass">
            <h2 className="a-title a-title-md">{passTitle}</h2>
            <p className="lb-pass-text">{passText}</p>
            <Link href="/leads" className="a-btn a-btn-block">
              Take a lead quest
            </Link>
          </section>
        </aside>
      </div>
    </GameData>
  );
}
