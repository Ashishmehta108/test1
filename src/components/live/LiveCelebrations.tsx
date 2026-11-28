"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { CelebrateToast } from "@/components/celebrate/CelebrateToast";
import { LevelUp } from "@/components/celebrate/LevelUp";
import { MomentGoals } from "@/components/celebrate/MomentGoals";
import { MomentMedal } from "@/components/celebrate/MomentMedal";
import { MomentMovedUp } from "@/components/celebrate/MomentMovedUp";
import { PrizeWon } from "@/components/celebrate/PrizeWon";
import { StreakKept } from "@/components/celebrate/StreakKept";
import { Announce, useAfter, wantsCalm } from "@/components/celebrate/parts";
import type { ServerFacts } from "@/components/game/GameData";
import { workOut } from "@/components/game/useMyGame";
import { LeagueBadge } from "@/components/league/LeagueBadge";
import { STAMPS, dayKey, leagueFor, ordinal, sendDays, type Level, type Stamp } from "@/lib/game";
import { todaysGoals } from "@/lib/goals";
import type { LiveState } from "./data";
import { Overlay } from "./Overlay";
import { readGameSeen, readLiveSeen, writeGameSeen, writeLiveSeen } from "./seen";

type Kind = "league" | "tier" | "medal" | "prize" | "goals" | "race" | "streak";
type Item = { id: number; play: number } & (
  | { kind: "league" | "tier"; level: number }
  | { kind: "medal"; place: 1 | 2 | 3 }
  | { kind: "prize"; stamp: Stamp }
  | { kind: "goals" }
  | { kind: "race"; from: number; to: number }
  | { kind: "streak"; days: number }
);
type NewItem = Item extends infer T ? (T extends Item ? Omit<T, "id" | "play"> : never) : never;

/** Who goes first when several are waiting: lower comes first. League, then tier, medal, prize, goals, race, streak. */
const PRIORITY: Record<Kind, number> = { league: 0, tier: 1, medal: 2, prize: 3, goals: 4, race: 5, streak: 6 };
/** Only these take over the screen, and only one at a time. The rest are small corner cards, at most two together. */
const isOverlay = (i: Item) => i.kind === "league" || i.kind === "medal" || i.kind === "prize";
const best = (items: Item[]) => items.reduce<Item | null>((a, b) => (!a || PRIORITY[b.kind] < PRIORITY[a.kind] || (PRIORITY[b.kind] === PRIORITY[a.kind] && b.id < a.id) ? b : a), null);

const GAP_MS = 300;
const FIRST_MS = 450;
const MAX_TOASTS = 2;
const TRY_VALUES = ["league", "tier", "prize", "points", "streak", "race", "medal", "goals"] as const;

type Props = {
  userId: string;
  total: number;
  level: Level;
  facts: ServerFacts;
  times: string[];
  live: LiveState;
};

/**
 * Plays the real celebrations, every time the moment happens. Mounted once in the app layout, so it stays alive
 * while people move between pages. Every time the layout re-renders with new numbers (after a server action or a
 * refresh) it compares them with the previous render and with what this browser last saw:
 * - league up: a centred card (a new tier inside the same league is a corner card)
 * - a new prize (stamp): a centred card; several wait their turn, 300ms apart
 * - points up: a floating "+N" near the level line, and the level bar fills (and overflows on a new tier)
 * - first email sent today: the streak card
 * - your 7-day place improved: the moved-up card
 * - last week's top 3: the medal, once per week
 * - all of today's goals done: the goals card, once per day
 * The first visit only remembers, so nobody gets a flood of old events.
 */
export function LiveCelebrations({ userId, total, level, facts, times, live }: Props) {
  const [queue, setQueue] = useState<Item[]>([]);
  const [overlay, setOverlay] = useState<Item | null>(null);
  const [toasts, setToasts] = useState<Item[]>([]);
  const [chip, setChip] = useState<{ n: number; by: number } | null>(null);
  const [calm, setCalm] = useState(false);
  const [tick, setTick] = useState(0);
  const nextId = useRef(1);
  const closedAt = useRef(0);
  const prev = useRef<{ total: number; level: number; progress: number; sentToday: boolean } | null>(null);
  const tried = useRef(false);

  useEffect(() => setCalm(wantsCalm()), []);

  // ---- Detect what is new whenever the numbers change (compared by value, not by identity). ----
  const key = JSON.stringify([userId, total, level.level, level.progress, facts, times, live]);
  useEffect(() => {
    const add: NewItem[] = [];
    const today = dayKey(new Date());
    const before = prev.current;
    const gameSeen = readGameSeen(userId);
    const liveSeen = readLiveSeen(userId);
    const game = workOut(facts, times);
    const sentToday = sendDays(times).has(today);

    // Level: a new league gets the full moment, a new tier inside the league the lighter one.
    if (gameSeen && level.level > gameSeen.level) {
      add.push({ kind: leagueFor(level.level).leagueIndex > leagueFor(gameSeen.level).leagueIndex ? "league" : "tier", level: level.level });
    }
    // Prizes (stamps) this browser has not seen yet.
    const stampsNow = game.earned.map((s) => s.id);
    if (gameSeen) for (const s of game.earned) if (!gameSeen.stamps.includes(s.id)) add.push({ kind: "prize", stamp: s });

    // Points that arrive while the page is open: every increase plays.
    if (before && total > before.total) {
      setChip((c) => ({ n: (c?.n ?? 0) + 1, by: total - before.total }));
      fillBar(before.progress, level.progress, level.level > before.level);
    }
    // The first send of the day while the page is open.
    if (before && !before.sentToday && sentToday && game.streak > 0 && liveSeen.streakDay !== today) {
      add.push({ kind: "streak", days: game.streak });
      liveSeen.streakDay = today;
    }
    // Your 7-day place got better since this browser last saw it.
    if (live.position !== null && liveSeen.place !== null && live.position < liveSeen.place) add.push({ kind: "race", from: liveSeen.place, to: live.position });
    liveSeen.place = live.position;
    // Last week's medal, once per week.
    if (liveSeen.medalWeek !== live.weekKey) {
      if (live.lastWeekPlace) add.push({ kind: "medal", place: live.lastWeekPlace });
      liveSeen.medalWeek = live.weekKey;
    }
    // All of today's goals (the three always-on ones), once per day.
    const goals = todaysGoals({ sentTimes: times, openTimes: live.openTimes, leadTimes: live.leadTimes }).slice(0, 3);
    if (goals.length === 3 && goals.every((g) => g.done) && liveSeen.goalsDay !== today) {
      add.push({ kind: "goals" });
      liveSeen.goalsDay = today;
    }

    // Preview only (never in production), on /graphics: ?try=league,prize,points,... shows those celebrations.
    if (process.env.NODE_ENV !== "production" && !tried.current && window.location.pathname === "/graphics") {
      tried.current = true;
      const wanted = (new URLSearchParams(window.location.search).get("try") ?? "").split(",").map((s) => s.trim());
      const all = wanted.includes("all");
      const on = (k: string) => all || wanted.includes(k);
      if (on("league")) add.push({ kind: "league", level: level.level });
      if (on("tier")) add.push({ kind: "tier", level: level.level });
      if (on("prize")) add.push({ kind: "prize", stamp: STAMPS.find((s) => s.id === "streak-5") ?? STAMPS[0] });
      if (on("medal")) add.push({ kind: "medal", place: 2 });
      if (on("goals")) add.push({ kind: "goals" });
      if (on("race")) add.push({ kind: "race", from: 3, to: 2 });
      if (on("streak")) add.push({ kind: "streak", days: Math.max(1, game.streak || 5) });
      if (on("points")) {
        setChip((c) => ({ n: (c?.n ?? 0) + 1, by: 4 }));
        fillBar(level.progress, Math.min(1, level.progress + 0.2), false);
      }
    }

    writeGameSeen(userId, { level: Math.max(level.level, gameSeen?.level ?? 0), stamps: Array.from(new Set([...(gameSeen?.stamps ?? []), ...stampsNow])), points: total });
    writeLiveSeen(userId, liveSeen);
    prev.current = { total, level: level.level, progress: level.progress, sentToday };
    if (add.length) setQueue((q) => [...q, ...add.map((a) => ({ ...a, id: nextId.current++, play: 0 }) as Item)]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // ---- Hand out the waiting ones: one centred card at a time (held while a form is open), at most two corner cards. ----
  useEffect(() => {
    if (!queue.length) return;
    const waitingOverlay = queue.filter(isOverlay);
    if (!overlay && waitingOverlay.length) {
      const wait = closedAt.current ? Math.max(0, GAP_MS - (Date.now() - closedAt.current)) : FIRST_MS;
      const t = window.setTimeout(() => {
        // Never take over while someone is typing in a form window: look again shortly.
        if (document.querySelector("dialog[open]")) {
          setTick((n) => n + 1);
          return;
        }
        const pick = best(waitingOverlay);
        if (!pick) return;
        setOverlay(pick);
        setQueue((q) => q.filter((i) => i.id !== pick.id));
      }, document.querySelector("dialog[open]") ? 600 : wait);
      return () => window.clearTimeout(t);
    }
    if (!overlay && !waitingOverlay.length && toasts.length < MAX_TOASTS) {
      const pick = best(queue);
      if (pick) {
        setToasts((t) => [...t, pick]);
        setQueue((q) => q.filter((i) => i.id !== pick.id));
      }
    }
  }, [queue, overlay, toasts, tick]);

  const closeOverlay = useCallback(() => {
    closedAt.current = Date.now();
    setOverlay(null);
  }, []);
  const closeToast = useCallback((id: number) => setToasts((t) => t.filter((i) => i.id !== id)), []);
  const bump = (id: number) => {
    const f = (i: Item) => (i.id === id ? { ...i, play: i.play + 1 } : i);
    setOverlay((o) => (o ? f(o) : o));
    setToasts((t) => t.map(f));
  };

  return (
    <>
      {chip && <PointsChip key={chip.n} by={chip.by} calm={calm} onDone={() => setChip((c) => (c && c.n === chip.n ? null : c))} />}
      {overlay && (
        <Overlay key={overlay.id} label={labelFor(overlay)} onClose={closeOverlay}>
          <OverlayBody item={overlay} level={level} calm={calm} onClose={closeOverlay} onReplay={() => bump(overlay.id)} />
        </Overlay>
      )}
      {toasts.length > 0 && (
        <div className="live-toasts">
          {toasts.map((t) => (
            <Toast key={t.id} item={t} level={level} calm={calm} onClose={() => closeToast(t.id)} onReplay={() => bump(t.id)} />
          ))}
        </div>
      )}
    </>
  );
}

function labelFor(i: Item): string {
  if (i.kind === "league") return `You reached ${leagueFor(i.level).leagueName} League`;
  if (i.kind === "medal") return "Your medal from last week";
  if (i.kind === "prize") return `You won ${i.stamp.name}`;
  return "Celebration";
}

function OverlayBody({ item, level, calm, onClose, onReplay }: { item: Item; level: Level; calm: boolean; onClose: () => void; onReplay: () => void }) {
  if (item.kind === "league") return <LevelUp level={item.level} full progress={level.progress} calm={calm} play={item.play} onDone={onClose} onReplay={onReplay} />;
  if (item.kind === "prize") return <PrizeWon stamp={item.stamp} calm={calm} play={item.play} onDone={onClose} onReplay={onReplay} />;
  if (item.kind === "medal") {
    return (
      <>
        <MomentMedal place={item.place} week="last week" calm={calm} play={item.play} onReplay={onReplay} />
        <button type="button" className="a-btn live-btn" onClick={onClose}>
          Nice
        </button>
      </>
    );
  }
  return null;
}

/** A corner card: a hairline white card with a close button, closing by itself after a while. */
function Card({ stayMs, onClose, children }: { stayMs: number; onClose: () => void; children: React.ReactNode }) {
  useAfter(stayMs, onClose);
  return (
    <div className="live-toast">
      <div className="live-toast-body">{children}</div>
      <button type="button" className="btn btn-quiet live-toast-x" aria-label="Close" onClick={onClose}>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
  );
}

function Toast({ item, level, calm, onClose, onReplay }: { item: Item; level: Level; calm: boolean; onClose: () => void; onReplay: () => void }) {
  if (item.kind === "tier") {
    const L = leagueFor(item.level);
    return (
      <CelebrateToast
        placement="stage"
        calm={calm}
        play={item.play}
        stayMs={8000}
        onDone={onClose}
        onReplay={onReplay}
        badge={<LeagueBadge level={item.level} size={44} decorative />}
        title={`You moved up to ${L.name}`}
        body={`Leagues never go down. ${level.toGo} ${level.toGo === 1 ? "point" : "points"} to ${L.nextName ?? "the top"}.`}
      />
    );
  }
  if (item.kind === "goals") {
    return (
      <Card stayMs={9000} onClose={onClose}>
        <MomentGoals calm={calm} play={item.play} onReplay={onReplay} />
      </Card>
    );
  }
  if (item.kind === "streak") {
    return (
      <Card stayMs={7000} onClose={onClose}>
        <StreakKept days={item.days} calm={calm} play={item.play} onReplay={onReplay} />
      </Card>
    );
  }
  if (item.kind === "race") {
    return (
      <Card stayMs={8000} onClose={onClose}>
        <div className="live-mini">
          <MomentMovedUp from={item.from} to={item.to} calm={calm} play={item.play} onReplay={onReplay} />
        </div>
        <p className="live-line a-title">You moved up to {ordinal(item.to)} this week</p>
        <Link href="/leaderboard" className="live-link" onClick={onClose}>
          See the leaderboard
        </Link>
      </Card>
    );
  }
  return null;
}

/** "+4" floats up beside the level line in the sidebar (or the bottom left when the sidebar is tucked away). */
function PointsChip({ by, calm, onDone }: { by: number; calm: boolean; onDone: () => void }) {
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  useAfter(calm ? 1600 : 1300, onDone);
  useEffect(() => {
    const el = Array.from(document.querySelectorAll<HTMLElement>(".side .lvl, .side .who-me")).find((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.left >= 0 && r.right <= window.innerWidth;
    });
    const r = el?.getBoundingClientRect();
    setAt(r ? { left: r.right - 36, top: r.top - 8 } : { left: 20, top: window.innerHeight - 64 });
  }, []);
  if (!at) return null;
  return (
    <span className={`live-chip a-num${calm ? " live-calm" : ""}`} style={{ left: at.left, top: at.top }} aria-hidden="true">
      <Announce text={`${by} ${by === 1 ? "point" : "points"} added`} />+{by}
    </span>
  );
}

/** The level bar under your name fills to the new spot; across a new tier it runs to the end first and starts over. */
function fillBar(from: number, to: number, crossed: boolean) {
  if (wantsCalm()) return;
  const pct = (n: number) => `${Math.round(Math.max(0, Math.min(1, n)) * 100)}%`;
  const frames: Keyframe[] = crossed
    ? [{ width: pct(from) }, { width: "100%", offset: 0.55 }, { width: "0%", offset: 0.56 }, { width: pct(to) }]
    : [{ width: pct(from) }, { width: pct(to) }];
  document.querySelectorAll<HTMLElement>(".side-lvl-bar > span, .lv-fill").forEach((el) => {
    if (typeof el.animate === "function") el.animate(frames, { duration: crossed ? 1100 : 700, easing: "cubic-bezier(.22, 1, .36, 1)" });
  });
}
