"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Announce } from "@/components/celebrate/parts";
import { TrackButton } from "@/components/TrackEmail";
import type { ServerFacts } from "@/components/game/GameData";
import { useMyGame } from "@/components/game/useMyGame";
import { dayKey, sendDays } from "@/lib/game";
import { FollowUpsDue } from "@/components/home/FollowUpsDue";
import type { DueItem } from "@/lib/follow-up-time";
import { hoursLeftText, todaysGoals, weekRace, type WeekRow } from "@/lib/goals";
import { Chest, CheckDot, Bolt, Flame, Tick, Trophy } from "./icons";
import { useNow } from "./useNow";

const GOAL_COLOURS = { send: "blue", open: "green", lead: "pink", followup: "orange" } as const;
const PLACE_TROPHY = [
  { fill: "var(--a-gold)", light: "var(--a-gold-light)" },
  { fill: "var(--a-silver)", light: "var(--a-silver-light)" },
  { fill: "var(--a-bronze)", light: "var(--a-bronze-light)" },
];
const pts = (n: number) => `${n} ${n === 1 ? "point" : "points"}`;

type Props = {
  meId: string;
  facts: ServerFacts;
  times: string[];
  total: number;
  opened: number;
  rows: WeekRow[];
  openTimes: string[];
  leadTimes: string[];
  /** Reminders due now (the longest overdue first). */
  followUps: DueItem[];
  /** When you wrote follow-ups for reminders that were due. */
  followUpTimes: string[];
};

/** The right-hand column of Home: your numbers, this week's race, today's goals and your week of streak days. */
export function SideColumn({ meId, facts, times, total, opened, rows, openTimes, leadTimes, followUps, followUpTimes }: Props) {
  const game = useMyGame(facts, times);
  const now = useNow();
  const streak = game?.streak ?? 0;
  // Streak at risk: after 5 pm, nothing sent today, and a streak to lose. Decided once per visit, so it never loops.
  const sentToday = !!now && sendDays(times).has(dayKey(now));
  const [atRisk, setAtRisk] = useState(false);
  const decided = useRef(false);
  useEffect(() => {
    if (decided.current || !now || !game) return;
    decided.current = true;
    if (now.getHours() >= 17 && !sentToday && streak > 0) setAtRisk(true);
  }, [now, game, sentToday, streak]);
  const risk = atRisk && !sentToday;
  return (
    <>
      <FollowUpsDue items={followUps} />
      <div className="h-strip">
        <span className="h-strip-item" style={{ color: "var(--a-orange-ink)" }} title="Day streak">
          <span className={risk ? "tt-breath" : undefined}>
            <Flame size={20} color="var(--a-orange)" inner={null} />
          </span>
          {game ? streak : " "}
        </span>
        <span className="h-strip-item" style={{ color: "var(--a-yellow-ink)" }} title="Points in all">
          <Bolt />
          {total}
        </span>
        <span className="h-strip-item" style={{ color: "var(--a-blue-ink)" }} title="Emails opened">
          <CheckDot />
          {opened} opened
        </span>
      </div>
      <Race rows={rows} meId={meId} now={now} />
      <Goals times={times} openTimes={openTimes} leadTimes={leadTimes} followUpTimes={followUpTimes} due={followUps.length} now={now} />
      <StreakCard times={times} streak={streak} ready={!!game} now={now} risk={risk} />
    </>
  );
}

function Race({ rows, meId, now }: { rows: WeekRow[]; meId: string; now: Date | null }) {
  const race = now ? weekRace(rows, meId, now) : null;
  let title: React.ReactNode = " ";
  let sub = " ";
  let tone = { fill: "var(--a-grey-edge)", light: "var(--a-grey)" };
  if (race) {
    if (!race.me || race.position === null) {
      title = "You're not in the race yet";
      sub = "Send a tracked email to earn your first points this week.";
    } else {
      title = (
        <>
          You&apos;re ranked <span className="h-rank">#{race.position}</span>
        </>
      );
      tone = PLACE_TROPHY[race.position - 1] ?? tone;
      if (race.position === 1) {
        sub = race.rival ? `You lead ${race.rival.name.split(" ")[0]} by ${pts(race.me.total - race.rival.total)}.` : "Nobody else has points this week yet.";
      } else if (race.ahead) {
        sub = `${pts(race.ahead.total - race.me.total)} behind ${race.ahead.name.split(" ")[0]}.`;
      }
    }
  }
  return (
    <section className="a-card a-card-pad h-side-card" aria-labelledby="race-title">
      <div className="a-card-head">
        <h3 id="race-title" className="a-title a-title-md">
          This week&apos;s race
        </h3>
        <Link href="/leaderboard" className="a-cap a-link">
          View board
        </Link>
      </div>
      <div className="h-race">
        <Trophy fill={tone.fill} light={tone.light} />
        <div className="h-race-text">
          <span className="h-race-title">{title}</span>
          <span className="h-race-sub">{sub}</span>
        </div>
      </div>
    </section>
  );
}

function Goals({
  times,
  openTimes,
  leadTimes,
  followUpTimes,
  due,
  now,
}: {
  times: string[];
  openTimes: string[];
  leadTimes: string[];
  followUpTimes: string[];
  due: number;
  now: Date | null;
}) {
  const goals = now ? todaysGoals({ sentTimes: times, openTimes, leadTimes, followUpTimes, followUpsDue: due }, now) : null;
  return (
    <section className="a-card a-card-pad h-side-card h-goals" aria-labelledby="goals-title">
      <div className="a-card-head">
        <h3 id="goals-title" className="a-title a-title-md">
          Today&apos;s goals
        </h3>
        <span className="a-cap" style={{ color: "var(--a-orange-ink)" }}>
          {now ? hoursLeftText(now) : " "}
        </span>
      </div>
      {(goals ?? [null, null, null]).map((g, i) => (
        <div key={g?.key ?? i} className="h-goal">
          {g ? (
            <>
              <span className={`a-badge a-badge-lg a-c-${GOAL_COLOURS[g.key]}`} aria-hidden="true">
                {g.need}
              </span>
              <div className="h-goal-body">
                <span className="h-goal-label">{g.label}</span>
                <div className="h-goal-bar">
                  <div className="a-bar" role="progressbar" aria-valuemin={0} aria-valuemax={g.need} aria-valuenow={g.have} aria-label={g.label}>
                    <span className="a-bar-fill" style={{ width: `${(g.have / g.need) * 100}%` }} />
                    <span className="a-bar-text h-goal-text">
                      {g.have} / {g.need}
                    </span>
                  </div>
                  <Chest done={g.done} />
                </div>
              </div>
            </>
          ) : (
            <div className="h-goal-body" style={{ minHeight: 56 }} />
          )}
        </div>
      ))}
    </section>
  );
}

const LETTERS = ["M", "T", "W", "T", "F", "S", "S"];

function StreakCard({ times, streak, ready, now, risk }: { times: string[]; streak: number; ready: boolean; now: Date | null; risk: boolean }) {
  const days = now ? sendDays(times) : null;
  const monday = now ? new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7)) : null;
  const todayKey = now ? dayKey(now) : "";
  const sentToday = !!days?.has(todayKey);
  return (
    <section className="a-card a-card-pad h-side-card" aria-labelledby="streak-title">
      <h3 id="streak-title" className="a-title a-title-md">
        {!ready ? " " : streak > 0 ? `${streak}-day streak` : "No streak yet"}
      </h3>
      <div className="a-days">
        {LETTERS.map((l, i) => {
          const d = monday ? new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i) : null;
          const on = !!d && !!days?.has(dayKey(d));
          return (
            <div key={i} className={`a-day${on ? " a-on" : ""}`}>
              {l}
              <span>{on && <Tick />}</span>
            </div>
          );
        })}
      </div>
      {risk ? (
        <>
          <p className="sm-nudge tt-nudge">Send one email today to keep your {streak}-day streak</p>
          <Announce text={`Send one email today to keep your ${streak}-day streak`} delay={300} />
          <TrackButton className="a-btn a-btn-sm sm-track tt-track">Track an email</TrackButton>
        </>
      ) : (
      <p className="h-streak-note">
        {!ready ? " " : sentToday ? "You have sent an email today. The streak is safe." : streak > 0 ? "Send one tracked email today to keep it going." : "Send a tracked email on a working day to start a streak."}
      </p>
      )}
    </section>
  );
}
