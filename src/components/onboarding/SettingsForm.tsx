"use client";

import { useActionState, useState } from "react";
import { saveSettings, type SettingsState } from "@/app/settings-actions";
import { SubmitButton } from "@/components/SubmitButton";
import { Notice } from "@/components/ui";
import { ChoiceGroup } from "./Choices";
import { dayOptions, goalOptions, ifOptions, remindOptions } from "./Onboarding";
import type { Settings } from "./options";

/** "Your settings" on the Account page: the same choices as setup, saved with one button. */
export function SettingsForm({ initial }: { initial: Settings }) {
  const [state, action] = useActionState<SettingsState, FormData>(saveSettings, {});
  const [remind, setRemind] = useState(initial.followUpAuto ? "yes" : "no");
  const [days, setDays] = useState(String(initial.followUpDays));
  const [when, setWhen] = useState<string>(initial.followUpIf);
  const [goal, setGoal] = useState(String(initial.dailyGoal));

  return (
    <form action={action} className="card-pad form st-form">
      {state.error && <Notice kind="error">{state.error}</Notice>}
      {state.saved && !state.error && <Notice kind="ok">Saved. Your settings are updated.</Notice>}

      <div className="field">
        <label htmlFor="st-name">Your name</label>
        <input id="st-name" name="name" className="input" defaultValue={initial.name} required maxLength={60} autoComplete="name" aria-invalid={state.field === "name" || undefined} />
        <span className="hint">This is how your team sees you on the leaderboard.</span>
      </div>

      <div className="st-group">
        <p className="st-label" id="st-remind">Remind me to follow up?</p>
        <ChoiceGroup name="remind" labelId="st-remind" options={remindOptions} value={remind} onChange={setRemind} compact />
        {remind === "yes" && <input type="hidden" name="followUpAuto" value="on" />}
      </div>

      {/* Kept in the form either way, so choosing "No" never loses the days you picked. */}
      <div className="st-group" hidden={remind !== "yes"}>
        <p className="st-label" id="st-days">After how many days?</p>
        <ChoiceGroup name="followUpDays" labelId="st-days" options={dayOptions} value={days} onChange={setDays} compact />
        <p className="st-label" id="st-if">When should we remind you?</p>
        <ChoiceGroup name="followUpIf" labelId="st-if" options={ifOptions} value={when} onChange={setWhen} compact />
      </div>

      <div className="st-group">
        <p className="st-label" id="st-goal">Emails to send each day</p>
        <ChoiceGroup name="dailyGoal" labelId="st-goal" options={goalOptions} value={goal} onChange={setGoal} compact />
      </div>

      <div className="actions">
        <SubmitButton className="btn btn-primary" pendingText="Saving…">Save settings</SubmitButton>
      </div>
    </form>
  );
}
