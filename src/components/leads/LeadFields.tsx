"use client";

import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { FormRow, FormSection } from "@/components/FormModal";
import { isEmail } from "@/lib/format";
import type { LeadField, LeadFormState } from "@/lib/leads";

export type LeadValues = Record<LeadField, string>;
export type LeadSuggestions = { companies?: string[]; industries?: string[]; countries?: string[]; sources?: string[]; tags?: string[] };

const EMPTY: LeadValues = { email: "", name: "", company: "", title: "", phone: "", website: "", city: "", country: "", industry: "", source: "", tags: "", notes: "" };

/** What's typed in the form. It lives with the pop-up so the preview and the save buttons can see it. */
export function useLeadValues(initial: Partial<Record<LeadField, string | null>> = {}) {
  const [values, setValues] = useState<LeadValues>(() => {
    const v = { ...EMPTY };
    for (const k of Object.keys(EMPTY) as LeadField[]) v[k] = initial[k] ?? "";
    return v;
  });
  const set = (key: LeadField, value: string) => setValues((v) => ({ ...v, [key]: value }));
  const reset = (keep: LeadField[] = []) => setValues((v) => ({ ...EMPTY, ...Object.fromEntries(keep.map((k) => [k, v[k]])) }));
  return { values, set, reset };
}

export const splitTags = (s: string) => s.split(",").map((t) => t.trim()).filter(Boolean);

/** "priya.sharma@acme.com" -> "Priya Sharma". Only when it clearly looks like a first and last name. */
export function nameFromEmail(email: string): string {
  const local = email.split("@")[0] ?? "";
  const parts = local.split(/[._-]/);
  if (parts.length < 2 || parts.length > 3 || !email.includes("@")) return "";
  if (!parts.every((p) => /^[a-z]{2,}$/i.test(p))) return "";
  return parts.map((p) => p[0].toUpperCase() + p.slice(1).toLowerCase()).join(" ");
}

/** "https://www.acme.com/" -> "acme.com", for showing. */
export function tidySite(s: string): string {
  return s.trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/+$/, "");
}

export function initialsOf(name: string, email: string): string {
  const words = (name.trim() || email.split("@")[0] || "").split(/[\s._-]+/).filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[words.length - 1][0] : (words[0] ?? "").slice(0, 2);
  return letters.toUpperCase() || "?";
}

function ErrorLine({ id, children }: { id: string; children: ReactNode }) {
  return (
    <span className="error" id={id} role="alert">
      {children}
    </span>
  );
}

/** One text box with an optional list of earlier answers to pick from. */
function Text({
  idPrefix,
  name,
  label,
  values,
  set,
  list,
  suggestions,
  type = "text",
  placeholder,
  required,
  autoFocus,
  disabled,
  hint,
  error,
  onBlur,
  autoComplete = "off",
}: {
  idPrefix: string;
  name: LeadField;
  label: string;
  values: LeadValues;
  set: (k: LeadField, v: string) => void;
  list?: string;
  suggestions?: string[];
  type?: string;
  placeholder?: string;
  required?: boolean;
  autoFocus?: boolean;
  disabled?: boolean;
  hint?: string;
  error?: string;
  onBlur?: () => void;
  autoComplete?: string;
}) {
  const id = `${idPrefix}-${name}`;
  const notes = [error ? `${id}-error` : "", hint ? `${id}-hint` : ""].filter(Boolean).join(" ") || undefined;
  return (
    <div className="field">
      <label htmlFor={id}>
        {label}
        {required && <span className="req" aria-hidden="true"> *</span>}
      </label>
      <input
        id={id}
        name={disabled ? undefined : name}
        type={type}
        className="input"
        value={values[name]}
        onChange={(e) => set(name, e.target.value)}
        onBlur={onBlur}
        required={required}
        autoFocus={autoFocus}
        disabled={disabled}
        maxLength={300}
        placeholder={placeholder}
        autoComplete={autoComplete}
        list={suggestions?.length ? list : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={notes}
        spellCheck={type === "email" ? false : undefined}
        autoCapitalize={type === "email" ? "off" : undefined}
      />
      {suggestions?.length && list ? (
        <datalist id={list}>
          {suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      ) : null}
      {hint && <span className="hint" id={`${id}-hint`}>{hint}</span>}
      {error && <ErrorLine id={`${id}-error`}>{error}</ErrorLine>}
    </div>
  );
}

/** Tags as little chips: type and press comma or Enter to add, Backspace to take the last one off. */
function TagInput({ idPrefix, value, onChange, suggestions = [] }: { idPrefix: string; value: string; onChange: (v: string) => void; suggestions?: string[] }) {
  const id = `${idPrefix}-tags`;
  const [draft, setDraft] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const chips = splitTags(value);
  const write = (list: string[]) => onChange(list.join(", "));
  const add = (raw: string) => {
    const next = [...chips];
    for (const t of splitTags(raw)) if (!next.some((c) => c.toLowerCase() === t.toLowerCase())) next.push(t);
    write(next);
    setDraft("");
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault(); // Enter here adds a tag; it doesn't save the lead
      if (draft.trim()) add(draft);
    } else if (e.key === "Backspace" && !draft && chips.length) {
      write(chips.slice(0, -1));
    }
  };
  const left = suggestions.filter((s) => !chips.some((c) => c.toLowerCase() === s.toLowerCase()));
  return (
    <div className="field">
      <label htmlFor={id}>Tags</label>
      <div className="lf-tags input" onClick={() => input.current?.focus()}>
        {chips.map((c) => (
          <span className="lf-chip" key={c}>
            {c}
            <button type="button" aria-label={`Remove ${c}`} onClick={() => write(chips.filter((x) => x !== c))}>
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </span>
        ))}
        <input
          ref={input}
          id={id}
          className="lf-tag-input"
          value={draft}
          maxLength={40}
          autoComplete="off"
          list={left.length ? `${id}-list` : undefined}
          placeholder={chips.length ? "" : "warm, saas"}
          aria-describedby={`${id}-hint`}
          onChange={(e) => {
            // Picking a suggestion from the list fills the box with exactly that tag: add it straight away.
            const v = e.target.value;
            const hit = left.find((s) => s === v);
            const kind = (e.nativeEvent as InputEvent).inputType;
            if (hit && (kind === undefined || kind === "insertReplacementText")) add(hit);
            else if (v.includes(",")) add(v);
            else setDraft(v);
          }}
          onKeyDown={onKey}
          onBlur={() => draft.trim() && add(draft)}
        />
      </div>
      <datalist id={`${id}-list`}>
        {left.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      <span className="hint" id={`${id}-hint`}>Type a tag and press comma or Enter.</span>
    </div>
  );
}

/** The lead's details as grouped fields, shared by the Add and Edit pop-ups. Put it inside a FormModal. */
export function LeadFields({
  idPrefix,
  state,
  values,
  set,
  suggestions = {},
  lockEmail = false,
  autoFocusEmail = true,
  side,
}: {
  idPrefix: string;
  state: LeadFormState;
  values: LeadValues;
  set: (k: LeadField, v: string) => void;
  suggestions?: LeadSuggestions;
  lockEmail?: boolean;
  autoFocusEmail?: boolean;
  /** Shown in the right-hand column, under the preview. */
  side?: ReactNode;
}) {
  const uid = useId();
  const dl = (n: string) => `${uid}-${n}`;
  const [blurred, setBlurred] = useState(false);
  const email = values.email.trim();
  const mine = !email ? "Enter their email address." : !isEmail(email) ? "That email address doesn't look right. It should look like priya@acme.com." : undefined;
  // An answer from the server counts only while the email is still what was sent.
  const fromServer = state.field === "email" && state.values?.email === email.toLowerCase() ? state.error : undefined;
  const emailError = fromServer ?? (blurred && email ? mine : undefined);
  const guess = values.name.trim() ? "" : nameFromEmail(email);

  return (
    <div className="form-cols">
      <div className="form-main">
        <FormSection title="Who">
          <Text
            idPrefix={idPrefix}
            name="email"
            label="Email"
            type="email"
            values={values}
            set={set}
            required
            autoFocus={autoFocusEmail && !lockEmail}
            disabled={lockEmail}
            placeholder="priya@acme.com"
            autoComplete="off"
            hint={lockEmail ? "Can't change the email once someone has started on this lead." : undefined}
            error={emailError}
            onBlur={() => setBlurred(true)}
          />
          <FormRow>
            <Text idPrefix={idPrefix} name="name" label="Name" values={values} set={set} placeholder={guess || "Priya Sharma"} autoComplete="off" />
            <Text idPrefix={idPrefix} name="title" label="Job title" values={values} set={set} placeholder="Head of Sales" />
          </FormRow>
          <Text idPrefix={idPrefix} name="phone" label="Phone" type="tel" values={values} set={set} placeholder="+44 7700 900123" />
        </FormSection>

        <FormSection title="Company">
          <FormRow>
            <Text idPrefix={idPrefix} name="company" label="Company" values={values} set={set} list={dl("company")} suggestions={suggestions.companies} placeholder="Acme" />
            <Text
              idPrefix={idPrefix}
              name="website"
              label="Website"
              values={values}
              set={set}
              placeholder="acme.com"
              onBlur={() => values.website && set("website", tidySite(values.website))}
            />
          </FormRow>
          <Text idPrefix={idPrefix} name="industry" label="Industry" values={values} set={set} list={dl("industry")} suggestions={suggestions.industries} placeholder="Software" />
        </FormSection>

        <FormSection title="Where">
          <FormRow>
            <Text idPrefix={idPrefix} name="city" label="City" values={values} set={set} placeholder="London" />
            <Text idPrefix={idPrefix} name="country" label="Country" values={values} set={set} list={dl("country")} suggestions={suggestions.countries} placeholder="United Kingdom" />
          </FormRow>
        </FormSection>

        <FormSection title="How you found them">
          <FormRow>
            <Text idPrefix={idPrefix} name="source" label="Source" values={values} set={set} list={dl("source")} suggestions={suggestions.sources} placeholder="LinkedIn" />
            <TagInput idPrefix={idPrefix} value={values.tags} onChange={(v) => set("tags", v)} suggestions={suggestions.tags} />
          </FormRow>
          <input type="hidden" name="tags" value={values.tags} />
        </FormSection>

        <FormSection title="Notes" description="Optional. Anything worth remembering about them.">
          <div className="field">
            <label htmlFor={`${idPrefix}-notes`} className="sr-only">
              Notes
            </label>
            <textarea id={`${idPrefix}-notes`} name="notes" className="input" rows={4} maxLength={2000} value={values.notes} onChange={(e) => set("notes", e.target.value)} />
          </div>
        </FormSection>
      </div>

      <aside className="form-side" aria-label="How this lead will look">
        <FormSection title="Preview" description="How they'll appear in the list.">
          <LeadPreview values={values} />
        </FormSection>
        {side}
      </aside>
    </div>
  );
}

function LeadPreview({ values }: { values: LeadValues }) {
  const email = values.email.trim();
  const name = values.name.trim();
  const tags = splitTags(values.tags);
  const line = [values.company.trim(), values.title.trim()].filter(Boolean).join(" · ");
  const site = tidySite(values.website);
  return (
    <div className="lp" aria-live="off">
      <span className="a-avatar lp-avatar" aria-hidden="true">{initialsOf(name, email)}</span>
      <div className="lp-body">
        <b className={name || email ? undefined : "faint"}>{name || email || "Their name"}</b>
        {name && <span className="lp-sub">{email || "their email"}</span>}
        {line && <span className="lp-sub">{line}</span>}
        {site && <span className="lp-sub">{site}</span>}
        {tags.length > 0 && (
          <span className="lp-tags">
            {tags.map((t) => (
              <span className="lf-chip" key={t}>{t}</span>
            ))}
          </span>
        )}
      </div>
      <span className="a-cap lp-status">Open</span>
    </div>
  );
}
