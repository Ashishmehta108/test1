"use client";

import { useEffect, useOptimistic, useRef, useState, useTransition } from "react";
import { Announce } from "@/components/celebrate/parts";
import { doneFollowUp, setFollowUp, snoozeFollowUp } from "@/app/actions";
import { TrackButton } from "@/components/TrackEmail";
import { useNow } from "@/components/home/useNow";
import {
  CHOICES,
  RULE_LABEL,
  SNOOZE_CHOICES,
  dayStartIso,
  dueWords,
  ordinal,
  pickedDayIso,
  type FollowUpPick,
  type FollowUpRuleKey,
} from "@/lib/follow-up-time";

export type Reminder = { at: string | null; rule: FollowUpRuleKey | null; doneAt: string | null };

type Props = {
  emailId: string;
  /** What the "Write follow-up" button opens the Track pop-up with. */
  pick: FollowUpPick;
  reminder: Reminder;
  /** The next email in the chain already exists. */
  nextId: string | null;
};

/** The follow-up card on an email's page: the reminder (set, change, snooze, done) and the big "Write follow-up" button. */
export function FollowUpCard({ emailId, pick, reminder, nextId }: Props) {
  const [shown, change] = useOptimistic(reminder, (_old, next: Reminder) => next);
  const [editing, setEditing] = useState(false);
  const [choice, setChoice] = useState<string>("2d");
  const [custom, setCustom] = useState("");
  const [rule, setRule] = useState<FollowUpRuleKey>("not_opened");
  const [, start] = useTransition();
  const now = useNow();
  // Done pops a check and the row slides away; Snooze slides it out to the right. Then the new state slides in.
  const [out, setOut] = useState<"done" | "snooze" | null>(null);
  const [entered, setEntered] = useState(0);
  const calm = useRef(false);
  useEffect(() => {
    calm.current = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }, []);
  const later = (kind: "done" | "snooze", fn: () => void) => {
    if (out) return;
    setOut(kind);
    window.setTimeout(
      () => {
        setOut(null);
        setEntered((n) => n + 1);
        fn();
      },
      calm.current ? 120 : kind === "done" ? 420 : 300,
    );
  };

  const active = shown.at && !shown.doneAt;
  const customIso = pickedDayIso(custom);
  const canSave = choice !== "custom" || !!customIso;

  function save() {
    const at = choice === "custom" ? customIso! : dayStartIso(CHOICES.find((c) => c.key === choice)!.days);
    setEditing(false);
    start(async () => {
      change({ at, rule, doneAt: null });
      await setFollowUp(emailId, rule, at);
    });
  }

  function snooze(days: number) {
    later("snooze", () => snoozeNow(days));
  }

  function snoozeNow(days: number) {
    start(async () => {
      change({ ...shown, at: new Date(Date.now() + days * 86_400_000).toISOString(), doneAt: null });
      await snoozeFollowUp(emailId, days);
    });
  }

  function done() {
    later("done", doneNow);
  }

  function doneNow() {
    start(async () => {
      change({ ...shown, doneAt: new Date().toISOString() });
      await doneFollowUp(emailId);
    });
  }

  const choosing = editing || (!shown.at && !nextId);
  const words = active && now ? dueWords(shown.at!, now) : null;

  return (
    <section className="card fu-card" aria-labelledby="fu-heading">
      <div className="card-head">
        <h2 id="fu-heading">Follow up</h2>
        {active && words && <span className={`fu-due${words.late || words.today ? " fu-due-now" : ""}`}>{words.text}</span>}
      </div>
      <div className="fu-body">
        {nextId ? (
          <p className="small muted">
            You wrote the {ordinal(pick.step)} email. It is below in the chain, with its own opens and clicks.
          </p>
        ) : choosing ? (
          <div className="fu-form">
            <p className="small muted">Remind me to follow up with {pick.name}.</p>
            <div className="fu-choices" role="radiogroup" aria-label="When">
              {CHOICES.map((c) => (
                <label key={c.key} className="fu-choice">
                  <input type="radio" name={`fu-when-${emailId}`} checked={choice === c.key} onChange={() => setChoice(c.key)} />
                  <span>{c.label}</span>
                </label>
              ))}
              <label className="fu-choice">
                <input type="radio" name={`fu-when-${emailId}`} checked={choice === "custom"} onChange={() => setChoice("custom")} />
                <span>Pick a date</span>
              </label>
            </div>
            {choice === "custom" && (
              <input
                type="date"
                className="input fu-date"
                aria-label="Follow-up date"
                value={custom}
                min={new Date().toLocaleDateString("en-CA")}
                onChange={(e) => setCustom(e.target.value)}
              />
            )}
            <div className="fu-choices" role="radiogroup" aria-label="Which emails">
              {(["not_opened", "always"] as const).map((r) => (
                <label key={r} className="fu-choice">
                  <input type="radio" name={`fu-rule-${emailId}`} checked={rule === r} onChange={() => setRule(r)} />
                  <span>{RULE_LABEL[r]}</span>
                </label>
              ))}
            </div>
            <div className="fu-actions">
              <button type="button" className="a-btn a-btn-sm" disabled={!canSave} onClick={save}>
                Set reminder
              </button>
              {editing && (
                <button type="button" className="a-btn a-btn-sm a-btn-ghost" onClick={() => setEditing(false)}>
                  Cancel
                </button>
              )}
            </div>
          </div>
        ) : active ? (
          <div className={`tt-swap${out ? ` tt-out-${out}` : entered ? " tt-in" : ""}`} key={entered}>
            <p className="small muted">
              {shown.rule === "not_opened" ? "Only if they haven't opened it." : "Whether or not they open it."}
            </p>
            <div className="fu-actions">
              <button type="button" className="a-btn a-btn-sm a-btn-ghost" onClick={() => setEditing(true)}>
                Change
              </button>
              {SNOOZE_CHOICES.map((s) => (
                <button key={s.days} type="button" className="a-btn a-btn-sm a-btn-ghost" onClick={() => snooze(s.days)}>
                  Snooze {s.label}
                </button>
              ))}
              <span className="tt-anchor">
                <button type="button" className="a-btn a-btn-sm a-c-green" onClick={done} disabled={!!out}>
                  Done
                </button>
                {out === "done" && (
                  <span className="tt-badge tt-badge-lg" aria-hidden="true">
                    <svg viewBox="0 0 16 16" width="14" height="14" focusable="false">
                      <path d="M3.5 8.5l3 3 6-6.5" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </span>
                )}
              </span>
            </div>
            {out && <Announce text={out === "done" ? "Follow-up done" : "Follow-up snoozed"} delay={0} />}
          </div>
        ) : (
          <div className={`tt-swap${entered ? " tt-in" : ""}`} key={`done-${entered}`}>
            <p className="small muted fu-done">Done. No follow-up needed.</p>
            <div className="fu-actions">
              <button type="button" className="a-btn a-btn-sm a-btn-ghost" onClick={() => setEditing(true)}>
                Set a new reminder
              </button>
            </div>
          </div>
        )}

        {!nextId && (
          <TrackButton className="a-btn a-btn-lg a-btn-block" followUp={pick}>
            Write follow-up
          </TrackButton>
        )}
      </div>
    </section>
  );
}
