"use client";

import { Announce, Count, Obj, Shadow, useAfter, withReplay } from "./parts";

/**
 * Email opened (about 1.3 seconds): an envelope's flap swings open and settles with a tiny bounce, a green check
 * badge pops on the corner, and "Priya opened your email · +3 points" appears with the points counting up.
 * Change `play` to run it again; pass `onReplay` to make the envelope a Play again button.
 */
function MomentOpenedInner({ name = "Priya", points, onDone, calm, onReplay }: { name?: string; points: number; onDone?: () => void; calm?: boolean; play?: number; onReplay?: () => void }) {
  useAfter(1400, onDone);
  return (
    <div className={`mo-wrap${calm ? " mo-calm" : ""}`}>
      <Announce text={`${name} opened your email. ${points} points`} />
      <Obj onReplay={onReplay} className="mo-env-obj">
        <div className="mo-env-wrap" aria-hidden="true">
          <Shadow className="mo-env-shadow" />
          <div className="mo-env mo-a">
            <span className="mo-env-flap mo-a" />
            <span className="mo-env-body" />
            <span className="mo-env-lines" />
          </div>
          <span className="mo-badge mo-a">
            <svg viewBox="0 0 16 16" width="14" height="14" focusable="false">
              <path d="M3.5 8.5l3 3 6-6.5" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
        </div>
      </Obj>
      <p className="mo-line mo-a mo-open-line" style={{ ["--d" as string]: "600ms" }} aria-hidden="true">
        <b>{name}</b> opened your email <span className="mo-dotsep">·</span> <span className="mo-pts">+<Count from={0} to={points} delay={650} duration={500} calm={calm} /> points</span>
      </p>
    </div>
  );
}

export const MomentOpened = withReplay(MomentOpenedInner, "MomentOpened");
