"use client";

import { useEffect, useState } from "react";
import { commit, readOnce, readStore } from "./store";

type Seen = Record<string, [number, number]>;
const openKey = (u: string) => `touch:opens:${u}`;
const initKey = (u: string) => `touch:seen-init:${u}`;

/** The status pill of a row in Home's list. When the email has opens this browser hasn't seen, a green check pops on it once. */
export function RowStatus({ userId, id, status, label, openCount, track }: { userId: string; id: string; status: string; label: string; openCount: number; track: boolean }) {
  const [pop, setPop] = useState(0);
  useEffect(() => {
    if (!track || openCount <= 0) return;
    if (readOnce<boolean>(initKey(userId)) === null) return; // the very first visit: nothing is "new" yet
    const prev = (readOnce<Seen>(openKey(userId)) ?? {})[id];
    if (!prev || openCount > prev[0]) {
      setPop((n) => n + 1);
      const t = window.setTimeout(() => setPop(0), 2000);
      return () => window.clearTimeout(t);
    }
  }, [userId, id, openCount, track]);
  return (
    <span className={`h-status h-s-${status} tt-status`}>
      {label}
      {pop > 0 && (
        <span className="tt-badge" key={pop} aria-hidden="true">
          <svg viewBox="0 0 16 16" width="10" height="10" focusable="false">
            <path d="M3.5 8.5l3 3 6-6.5" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      )}
    </span>
  );
}

/** Goes after the list: remembers what was seen, once every row has compared itself. */
export function SeenInit({ userId, rows }: { userId: string; rows: { id: string; o: number; c: number }[] }) {
  const sig = rows.map((r) => `${r.id}:${r.o}:${r.c}`).join("|");
  useEffect(() => {
    const map = readStore<Seen>(openKey(userId)) ?? {};
    for (const r of rows) map[r.id] = [r.o, r.c];
    commit(openKey(userId), map);
    commit(initKey(userId), true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, sig]);
  return null;
}
