"use client";

import { useEffect, useRef, useState } from "react";
import { MomentLeadClaimed } from "@/components/celebrate/MomentLeadClaimed";
import { MomentOpened } from "@/components/celebrate/MomentOpened";
import { Announce } from "@/components/celebrate/parts";
import { POINTS_CLICKED, POINTS_OPENED } from "@/lib/game";
import { readStore, writeStore } from "./store";
import { Strip } from "./Strip";

type Seen = Record<string, [number, number]>;

type Props = {
  userId: string;
  emailId: string;
  /** Only the sender sees the opened moment (the points are theirs). */
  mine: boolean;
  sent: boolean;
  name: string;
  openCount: number;
  clickCount: number;
  /** The lead this email was written for, while it is still held (not yet sent). */
  lead: { name: string; contact: string } | null;
  step: number;
  /** How many days a claimed lead is held. */
  holdDays: number;
  createdAt: string | null;
};

/**
 * The little moments at the top of the email page, each shown once per browser:
 * new opens or clicks since you last looked, a lead you just claimed, and a follow-up you just started.
 */
export function ArrivalMoments(p: Props) {
  const [show, setShow] = useState<{ opened: number; lead: boolean; follow: boolean }>({ opened: 0, lead: false, follow: false });
  const ran = useRef(false);
  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    const key = `touch:opens:${p.userId}`;
    const map = readStore<Seen>(key) ?? {};
    const prev = map[p.emailId];
    let points = 0;
    if (p.mine && p.sent) {
      if (p.openCount > 0 && (!prev || prev[0] === 0)) points += POINTS_OPENED;
      if (p.clickCount > 0 && (!prev || prev[1] === 0)) points += POINTS_CLICKED;
    }
    map[p.emailId] = [p.openCount, p.clickCount];
    writeStore(key, map);

    let lead = false;
    if (p.lead) {
      const k = `touch:claimed:${p.emailId}`;
      if (readStore<boolean>(k) === null) {
        lead = true;
        writeStore(k, true);
      }
    }
    let follow = false;
    if (p.step > 1 && !p.sent && p.createdAt && Date.now() - new Date(p.createdAt).getTime() < 120_000) {
      const k = `touch:fu:${p.emailId}`;
      if (readStore<boolean>(k) === null) {
        follow = true;
        writeStore(k, true);
      }
    }
    if (points || lead || follow) setShow({ opened: points, lead, follow });
  }, [p.userId, p.emailId, p.mine, p.sent, p.openCount, p.clickCount, p.lead, p.step, p.createdAt]);

  if (!show.opened && !show.lead && !show.follow) return null;
  return (
    <div className="tt-moments">
      {show.opened > 0 && (
        <Strip ttl={4200}>
          <MomentOpened name={p.name} points={show.opened} />
        </Strip>
      )}
      {show.lead && p.lead && (
        <Strip ttl={4000}>
          <MomentLeadClaimed days={p.holdDays} lead={p.lead.name} contact={p.lead.contact} />
        </Strip>
      )}
      {show.follow && (
        <Strip ttl={3200} className="tt-strip-small">
          <span className="tt-started">
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
              <path d="M3.5 8.5l3 3 6-6.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Follow-up {p.step} started
          </span>
          <Announce text={`Follow-up ${p.step} started`} delay={0} />
        </Strip>
      )}
    </div>
  );
}
