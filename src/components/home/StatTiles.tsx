"use client";

import type { ServerFacts } from "@/components/game/GameData";
import { useMyGame } from "@/components/game/useMyGame";
import { Clock, Cursor, EnvelopeOpen, Flame, Plane } from "./icons";

type Props = {
  /** Your own results show the streak; someone else's (an admin looking) show clicks instead. */
  self: boolean;
  facts?: ServerFacts;
  times?: string[];
  sent: number;
  sentMonth: number;
  openedPercent: string;
  openedOf: string;
  clickedPercent: string;
  typical: string;
  typicalNote: string;
};

function Tile({ color, icon, value, label, pill }: { color: string; icon: React.ReactNode; value: React.ReactNode; label: string; pill?: string }) {
  return (
    <div className={`a-tile a-c-${color}`}>
      <span className="a-badge a-badge-lg" aria-hidden="true">
        {icon}
      </span>
      <div className="h-tile-body">
        <span className="a-num">{value}</span>
        <span className="a-tile-label">{label}</span>
      </div>
      {pill && <span className="a-pill">{pill}</span>}
    </div>
  );
}

/** The four headline numbers. The streak tile turns solid orange while a streak is running. */
export function StatTiles(p: Props) {
  const game = useMyGame(p.facts ?? ({ sent: 0, opened: 0, linkClicks: 0, fastestOpenMs: null, mostOpens: 0, sent30: 0, opened30: 0 } as ServerFacts), p.times ?? []);
  const streak = game?.streak ?? 0;
  return (
    <div className="a-tiles">
      {p.self && (
        <div className={`a-tile a-c-orange${streak > 0 ? " a-filled" : ""}`}>
          {streak > 0 ? <Flame size={30} /> : <Flame size={30} color="var(--a-grey-ink)" inner={null} />}
          <div className="h-tile-body">
            <span className="a-num">{game ? streak : " "}</span>
            <span className="a-tile-label">Day streak</span>
          </div>
        </div>
      )}
      <Tile color="blue" icon={<Plane size={22} />} value={p.sent} label="Emails sent" pill={p.sentMonth > 0 ? `${p.sentMonth} this month` : undefined} />
      <Tile color="green" icon={<EnvelopeOpen size={22} />} value={p.openedPercent} label={p.openedOf} />
      {!p.self && <Tile color="purple" icon={<Cursor size={20} />} value={p.clickedPercent} label="Clicked a link" />}
      <Tile color="purple" icon={<Clock size={22} />} value={p.typical} label="Typical time to open" pill={p.typicalNote || undefined} />
    </div>
  );
}
