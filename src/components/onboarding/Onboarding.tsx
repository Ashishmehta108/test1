"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { completeOnboarding } from "@/app/settings-actions";
import { Rays } from "@/components/celebrate/parts";
import { THEME_COOKIE, type Theme } from "@/lib/theme";
import { BellIcon, BellOffIcon, CalendarIcon, ChoiceGroup, EnvelopeIcon, FlameScale, LookPreview, type Option } from "./Choices";
import { Mascot, Speaker } from "./Mascot";
import { DAY_CHOICES, GOAL_CHOICES, IF_CHOICES, THEME_CHOICES, type Settings } from "./options";

type StepId = "welcome" | "name" | "remind" | "when" | "goal" | "look" | "summary";

const ALL: StepId[] = ["welcome", "name", "remind", "when", "goal", "look", "summary"];

export const dayOptions: Option[] = DAY_CHOICES.map((n) => ({ value: String(n), title: `${n} days`, icon: <CalendarIcon n={n} /> }));
export const ifOptions: Option[] = IF_CHOICES.map((o) => ({ value: o.value, title: o.title, sub: o.value === "always" ? o.sub : undefined, tag: o.value === "not_opened" ? "Recommended" : undefined, icon: <EnvelopeIcon open={o.value === "always"} /> }));
export const goalOptions: Option[] = GOAL_CHOICES.map((g, i) => ({
  value: String(g.n),
  title: g.label,
  sub: `${g.n} emails a day`,
  icon: <FlameScale lit={(i + 1) as 1 | 2 | 3 | 4} />,
}));
export const remindOptions: Option[] = [
  { value: "yes", title: "Yes, remind me", icon: <BellIcon /> },
  { value: "no", title: "No, I'll remember myself", icon: <BellOffIcon /> },
];
const lookOptions: Option[] = THEME_CHOICES.map((o) => ({ value: o.value, title: o.title, icon: <LookPreview mode={o.value} /> }));

function applyTheme(next: Theme) {
  const root = document.documentElement;
  if (next === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", next);
  try {
    const secure = window.location.protocol === "https:" ? "; secure" : "";
    document.cookie =
      next === "system"
        ? `${THEME_COOKIE}=; path=/; max-age=0; samesite=lax${secure}`
        : `${THEME_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax${secure}`;
  } catch {
    /* the page still switches; it just won't be remembered */
  }
}

export function Onboarding({ firstName, initial, theme: startTheme }: { firstName: string; initial: Settings; theme: Theme }) {
  const [step, setStep] = useState<StepId>("welcome");
  const [dir, setDir] = useState<"fwd" | "back">("fwd");
  const [leaving, setLeaving] = useState(false);
  const [name, setName] = useState(initial.name);
  const [remind, setRemind] = useState<string | null>(null);
  const [days, setDays] = useState(String(initial.followUpDays));
  const [when, setWhen] = useState<string>(initial.followUpIf);
  const [goal, setGoal] = useState<string | null>(null);
  const [look, setLook] = useState<Theme>(startTheme);
  const [fromSummary, setFromSummary] = useState(false);
  const [celebrating, setCelebrating] = useState(false);
  const [problem, setProblem] = useState("");
  const [, startTransition] = useTransition();
  const heading = useRef<HTMLHeadingElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const first = useRef(true);

  const steps = ALL.filter((s) => s !== "when" || remind !== "no");
  const idx = steps.indexOf(step);
  const pct = Math.max(4, Math.round((idx / (steps.length - 1)) * 100));

  const ready =
    step === "name" ? name.trim().length > 0 :
    step === "remind" ? remind !== null :
    step === "goal" ? goal !== null :
    true;

  // Each new step: put the cursor on its heading so keyboard and screen-reader users start at the top.
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    heading.current?.focus({ preventScroll: true });
  }, [step]);

  const go = (to: StepId, d: "fwd" | "back") => {
    if (leaving) return;
    setDir(d);
    setLeaving(true);
    window.setTimeout(() => {
      setStep(to);
      setLeaving(false);
    }, 140);
  };

  const next = () => {
    if (!ready || celebrating) return;
    if (step === "summary") return start();
    if (fromSummary) {
      if (step === "remind" && remind === "yes") return go("when", "fwd");
      setFromSummary(false);
      return go("summary", "fwd");
    }
    const i = steps.indexOf(step);
    go(steps[i + 1], "fwd");
  };
  const back = () => {
    if (idx <= 0 || celebrating) return;
    if (fromSummary) { setFromSummary(false); return go("summary", "back"); }
    go(steps[idx - 1], "back");
  };
  const change = (to: StepId) => { setFromSummary(true); go(to, "back"); };

  const start = () => {
    setProblem("");
    setCelebrating(true);
    const fd = new FormData(formRef.current ?? undefined);
    // Let the little celebration play, then save and head Home.
    window.setTimeout(() => {
      startTransition(async () => {
        try {
          await completeOnboarding(fd);
        } catch {
          setCelebrating(false);
          setProblem("We couldn't save just now. Please press Start again.");
        }
      });
    }, 1700);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    const t = e.target as HTMLElement;
    if (t.tagName === "BUTTON" || t.tagName === "A") return;
    e.preventDefault();
    next();
  };

  const remindText = remind === "yes" ? `After ${days} days, ${when === "always" ? "either way" : "only if they haven't opened it"}` : "No reminders";
  const goalLabel = GOAL_CHOICES.find((g) => String(g.n) === goal);
  const lookLabel = THEME_CHOICES.find((o) => o.value === look)?.title ?? "";

  const body = () => {
    switch (step) {
      case "welcome":
        return (
          <div className="ob-hero">
            <Speaker headingRef={heading}>Hi {firstName}! Let&apos;s set up Open Tracker in a minute.</Speaker>
            <p className="ob-lede">A few quick questions, one at a time. You can change every answer later in Settings.</p>
          </div>
        );
      case "name":
        return (
          <>
            <Speaker headingRef={heading} id="ob-q">What should we call you?</Speaker>
            <div className="ob-field">
              <label htmlFor="ob-name" className="ob-sr">Your name</label>
              <input id="ob-name" className="ob-input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={60} placeholder="Your name" />
              <p className="ob-help">This is how your team sees you on the leaderboard.</p>
            </div>
          </>
        );
      case "remind":
        return (
          <>
            <Speaker headingRef={heading} id="ob-q">Should we remind you to follow up?</Speaker>
            <ChoiceGroup name="remind" labelId="ob-q" options={remindOptions} value={remind} onChange={setRemind} />
          </>
        );
      case "when":
        return (
          <>
            <Speaker headingRef={heading} id="ob-q">After how many days?</Speaker>
            <ChoiceGroup name="days" labelId="ob-q" options={dayOptions} value={days} onChange={setDays} compact />
            <h2 className="ob-sub" id="ob-q2">When should we remind you?</h2>
            <ChoiceGroup name="when" labelId="ob-q2" options={ifOptions} value={when} onChange={setWhen} />
          </>
        );
      case "goal":
        return (
          <>
            <Speaker headingRef={heading} id="ob-q">How many emails do you want to send a day?</Speaker>
            <ChoiceGroup name="goal" labelId="ob-q" options={goalOptions} value={goal} onChange={setGoal} />
            <p className="ob-help">You can change this anytime in Settings.</p>
          </>
        );
      case "look":
        return (
          <>
            <Speaker headingRef={heading} id="ob-q">Pick how it looks</Speaker>
            <ChoiceGroup name="look" labelId="ob-q" options={lookOptions} value={look} onChange={(v) => { setLook(v as Theme); applyTheme(v as Theme); }} compact />
          </>
        );
      case "summary":
        return (
          <>
            <Speaker headingRef={heading} id="ob-q">All set? Here&apos;s what you picked.</Speaker>
            <dl className="ob-recap">
              {[
                ["Your name", name.trim(), "name"],
                ["Reminders", remindText, "remind"],
                ["Daily goal", goalLabel ? `${goalLabel.label}, ${goalLabel.n} emails a day` : "", "goal"],
                ["Look", lookLabel, "look"],
              ].map(([k, v, to]) => (
                <div className="ob-row" key={k}>
                  <div><dt>{k}</dt><dd>{v}</dd></div>
                  <button type="button" className="ob-change" onClick={() => change(to as StepId)} aria-label={`Change ${k.toLowerCase()}`}>Change</button>
                </div>
              ))}
            </dl>
            {problem && <p className="ob-problem" role="alert">{problem}</p>}
          </>
        );
    }
  };

  const cta = step === "welcome" ? "Let's go" : step === "summary" ? "Start" : "Continue";

  return (
    <div className="ob" onKeyDown={onKey}>
      <header className="ob-top">
        <button type="button" className="ob-back" onClick={back} disabled={idx <= 0} aria-label="Go back">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
        </button>
        <div className="ob-progress" role="progressbar" aria-label="Setup progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <span style={{ width: `${pct}%` }} />
        </div>
      </header>

      <main className="ob-main">
        <div key={step} className={`ob-step ob-dir-${dir}${leaving ? " is-leaving" : ""}`}>{body()}</div>
      </main>

      <form ref={formRef} onSubmit={(e) => e.preventDefault()} aria-hidden="true" hidden>
        <input type="hidden" name="name" value={name.trim()} />
        {remind === "yes" && <input type="hidden" name="followUpAuto" value="on" />}
        <input type="hidden" name="followUpDays" value={days} />
        <input type="hidden" name="followUpIf" value={when} />
        <input type="hidden" name="dailyGoal" value={goal ?? String(initial.dailyGoal)} />
        <input type="hidden" name="theme" value={look} />
      </form>

      <footer className="ob-foot">
        <button type="button" className="a-btn a-btn-lg a-btn-block ob-go" disabled={!ready || celebrating} onClick={next}>{cta}</button>
      </footer>

      {celebrating && (
        <div className="ob-party" role="status">
          <div className="ob-party-art">
            <Rays color="var(--a-blue)" delay={200} />
            <Mascot size={112} className="ob-m-big" />
          </div>
          <p className="ob-party-title a-title">You&apos;re all set, {firstName}!</p>
          <span className="ob-stamp">Ready</span>
        </div>
      )}
    </div>
  );
}
