"use client";

import { usePathname } from "next/navigation";
import { useActionState, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createEmail, findLastSent, trackSettings, type TrackState } from "@/app/actions";
import type { LastSent } from "@/lib/lead-claim";
import type { LeadPick } from "@/lib/leads";
import { followUpLine, ordinal, type FollowUpPick } from "@/lib/follow-up-time";
import { isEmail } from "@/lib/format";
import { POINTS_OPENED, POINTS_SENT } from "@/lib/game";
import { linksIn, MAX_NOTES, subjectOf } from "@/lib/notes";
import { FormModal, FormSection } from "./FormModal";
import { MarkdownTextarea } from "./MarkdownTextarea";

const OPEN_EVENT = "track-email:open";
const EXAMPLE = `Q4 offer for Priya

- Sent the new pricing: yourcompany.com/pricing
- Follow up on Friday if no reply`;

/**
 * Any button that opens the "Track an email" form. Pass `lead` to start from a lead on the team list,
 * or `followUp` to write the next email in a chain (same person, address fixed).
 */
export function TrackButton({
  className = "btn btn-primary",
  children,
  lead,
  followUp,
}: {
  className?: string;
  children: ReactNode;
  lead?: LeadPick;
  followUp?: FollowUpPick;
}) {
  return (
    <button type="button" className={className} onClick={() => window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { lead, followUp } }))}>
      {children}
    </button>
  );
}

function firstLine(lead: LeadPick) {
  const who = lead.name?.trim().split(/\s+/)[0] || lead.email;
  return `Email to ${who}${lead.company ? ` at ${lead.company}` : ""}\n\n`;
}

/** The form itself. It lives once in the app shell and opens from any TrackButton. */
export function TrackEmailModal() {
  const [open, setOpen] = useState(false);
  const [openCount, setOpenCount] = useState(0);
  const [lead, setLead] = useState<LeadPick | null>(null);
  const [followUp, setFollowUp] = useState<FollowUpPick | null>(null);
  const [recipient, setRecipient] = useState("");
  const [notes, setNotes] = useState("");
  const [touched, setTouched] = useState(false);
  // New email or Follow-up (only a free choice when the pop-up was opened plain).
  const [kind, setKind] = useState<"new" | "follow">("new");
  const [reminder, setReminder] = useState<{ auto: boolean; days: number; rule: "always" | "not_opened" } | null>(null);
  // The latest sent email to the address that was looked up (null = never emailed).
  const [found, setFound] = useState<{ address: string; last: LastSent } | null>(null);
  const [looking, setLooking] = useState(false);
  const [state, action] = useActionState<TrackState, FormData>(createEmail, {});
  // The result that was already on screen when the pop-up last opened. Its message is old news.
  const [staleState, setStaleState] = useState<TrackState | null>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const path = usePathname();
  // What the open handler needs to see, without re-attaching the listener every keystroke.
  const live = useRef({ lead, followUp, recipient, notes, state });
  live.current = { lead, followUp, recipient, notes, state };
  // What was typed by hand, set aside while a lead is on screen so the two never mix.
  const manual = useRef({ recipient: "", notes: "" });

  useEffect(() => {
    const show = (e: Event) => {
      const detail = (e as CustomEvent<{ lead?: LeadPick; followUp?: FollowUpPick }>).detail;
      const next: LeadPick | null = detail?.lead ?? null;
      const nextFollow: FollowUpPick | null = detail?.followUp ?? null;
      const cur = live.current;
      if (nextFollow) {
        if (!cur.lead && !cur.followUp) manual.current = { recipient: cur.recipient, notes: cur.notes };
        const sameOne = cur.followUp?.parentId === nextFollow.parentId;
        const typedOwn = sameOne && cur.notes !== followUpLine(nextFollow);
        setLead(null);
        setFollowUp(nextFollow);
        setRecipient(nextFollow.recipient);
        if (!typedOwn) setNotes(followUpLine(nextFollow));
      } else if (next) {
        if (!cur.lead && !cur.followUp) manual.current = { recipient: cur.recipient, notes: cur.notes };
        const sameLead = cur.lead?.id === next.id;
        const typedOwn = sameLead && cur.notes !== firstLine(next);
        setFollowUp(null);
        setLead(next);
        setRecipient(next.email);
        if (!typedOwn) setNotes(firstLine(next));
      } else if (cur.lead || cur.followUp) {
        // Back to a plain open: bring back what was typed by hand before the lead or follow-up.
        setLead(null);
        setFollowUp(null);
        setRecipient(manual.current.recipient);
        setNotes(manual.current.notes);
      }
      setTouched(false);
      setStaleState(cur.state);
      setOpenCount((n) => n + 1);
      setOpen(true);
    };
    window.addEventListener(OPEN_EVENT, show);
    return () => window.removeEventListener(OPEN_EVENT, show);
  }, []);

  // The person's own reminder settings, fetched the first time the pop-up opens.
  useEffect(() => {
    if (!open || reminder) return;
    let cancelled = false;
    trackSettings().then((r) => !cancelled && setReminder(r), () => undefined);
    return () => {
      cancelled = true;
    };
  }, [open, reminder]);

  // With a lead the address is fixed, so start in the notes instead.
  useEffect(() => {
    if (open && (lead || followUp)) bodyRef.current?.querySelector("textarea")?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openCount]);

  // After saving, the app moves to the new email's steps page: close and clear the form.
  useEffect(() => {
    setOpen(false);
    setLead(null);
    setFollowUp(null);
    setRecipient("");
    setNotes("");
    setTouched(false);
    setKind("new");
    setFound(null);
    manual.current = { recipient: "", notes: "" };
  }, [path]);

  const address = recipient.trim().toLowerCase();
  const plain = !lead && !followUp;
  const asFollowUp = followUp ? true : plain && kind === "follow";
  const lookupReady = found?.address === address;
  // The earlier email this one follows, when the address was looked up and one was found.
  const earlier = plain && kind === "follow" && lookupReady ? found.last : null;

  async function look() {
    if (!plain || kind !== "follow" || !isEmail(address) || found?.address === address) return;
    setLooking(true);
    try {
      const last = await findLastSent(address);
      setFound({ address, last });
    } catch {
      setFound(null);
    } finally {
      setLooking(false);
    }
  }
  // Switching to Follow-up with an address already typed looks it up straight away.
  useEffect(() => {
    if (kind === "follow") void look();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);

  const helper = (() => {
    if (followUp) return `Follow-up ${followUp.step} to ${followUp.name}${followUp.subject?.trim() ? ` · after “${followUp.subject.trim()}”` : ""}`;
    if (lead || kind === "new") {
      if (!reminder) return "";
      if (!reminder.auto) return "No follow-up reminder (you turned it off in Settings)";
      return `We'll remind you to follow up in ${reminder.days} ${reminder.days === 1 ? "day" : "days"}${reminder.rule === "not_opened" ? " if they don't open it" : ""}.`;
    }
    if (!isEmail(address)) return "Type their email address and we'll find your earlier email to them.";
    if (looking || !lookupReady) return "Looking for your earlier email…";
    if (found?.last) {
      const l = found.last;
      return `Follow-up ${l.step + 1} to ${l.name}${l.subject?.trim() ? ` · after “${l.subject.trim()}”` : ""}`;
    }
    return "You haven't emailed this person yet, so this will be a new email";
  })();

  function dropLead() {
    setLead(null);
    setRecipient("");
    manual.current = { recipient: "", notes: manual.current.notes };
    setTimeout(() => emailRef.current?.focus(), 0);
  }

  const subject = useMemo(() => subjectOf(notes), [notes]);
  const links = useMemo(() => linksIn(notes), [notes]);
  const emailError = !recipient.trim()
    ? "Enter their email address."
    : !isEmail(recipient.trim())
      ? "That email address doesn't look right. It should look like priya@acme.com."
      : undefined;
  const fresh = state !== staleState; // results from before this open don't show again
  const shownEmailError = touched ? emailError : fresh ? state.errors?.recipient : undefined;

  return (
    <FormModal
      open={open}
      onClose={() => setOpen(false)}
      title={followUp ? `Follow-up ${followUp.step} to ${followUp.name}` : "Track an email"}
      description={
        followUp
          ? "A new tracking picture for the next email. It is tracked on its own and joined to your first email."
          : lead
            ? "Pick the details, then paste the tracking picture into Gmail. This lead is held for you once you save."
            : "You'll get an invisible picture to paste into your Gmail message."
      }
      size="full"
      action={action}
      onSubmit={(e) => {
        setTouched(true);
        if (emailError) {
          e.preventDefault();
          emailRef.current?.focus();
        }
      }}
      submitLabel="Create tracking picture"
      pendingText="Creating…"
      error={fresh ? state.message : undefined}
      note={`Earns ${POINTS_SENT} point once sent, ${POINTS_OPENED} more when opened.`}
    >
      <div className="form-cols">
        <div className="form-main" ref={bodyRef}>
          <FormSection title="What kind of email">
            <div className="segmented" role="group" aria-label="What kind of email">
              {(["new", "follow"] as const).map((k) => {
                const on = asFollowUp ? k === "follow" : k === "new";
                return (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={on}
                    disabled={!plain && !on}
                    onClick={() => plain && setKind(k)}
                  >
                    {k === "new" ? "New email" : "Follow-up"}
                  </button>
                );
              })}
            </div>
            <p className="form-read faint" aria-live="polite">{helper}</p>
            {earlier && <input type="hidden" name="followUpOf" value={earlier.id} />}
          </FormSection>

          <FormSection title="Who it's for" description={followUp ? `The same person as your ${ordinal(followUp.step - 1)} email, so the address can't change.` : lead ? "This lead is held for you once you save, so nobody else on the team emails them." : "One tracking picture is made for this one person."}>
            <div className="field">
              <label htmlFor="track-recipient">
                Their email address<span className="req" aria-hidden="true"> *</span>
              </label>
              <input
                ref={emailRef}
                id="track-recipient"
                name="recipient"
                type="email"
                className="input"
                required
                autoFocus={!lead && !followUp}
                readOnly={!!(lead || followUp)}
                aria-readonly={lead || followUp ? true : undefined}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                placeholder="priya@acme.com"
                value={recipient}
                aria-invalid={shownEmailError ? true : undefined}
                aria-describedby={shownEmailError ? "track-recipient-error" : undefined}
                onChange={(e) => setRecipient(e.target.value)}
                onBlur={look}
              />
              {lead && (
                <>
                  <input type="hidden" name="leadId" value={lead.id} />
                  <div className="modal-lead">
                    <span className="a-cap">From your leads</span>
                    <span className="small">
                      {lead.name || lead.email}{lead.company ? `, ${lead.company}` : ""}
                    </span>
                    <button type="button" className="btn btn-quiet btn-sm" onClick={dropLead}>Use a different address</button>
                  </div>
                </>
              )}
              {followUp && (
                <>
                  <input type="hidden" name="followUpOf" value={followUp.parentId} />
                  <div className="modal-lead">
                    <span className="small">Follow-up {followUp.step} to {followUp.name}</span>
                  </div>
                </>
              )}
              {shownEmailError && (
                <span className="error" id="track-recipient-error" role="alert">{shownEmailError}</span>
              )}
            </div>
          </FormSection>

          <FormSection title="Notes" description="Optional. Their name, what the email is about, anything you want to remember.">
            <MarkdownTextarea
              label="Notes"
              hideLabel
              name="notes"
              value={notes}
              onChange={setNotes}
              rows={10}
              maxLength={MAX_NOTES}
              placeholder={EXAMPLE}
              error={fresh ? state.errors?.notes : undefined}
            />
          </FormSection>
        </div>

        <aside className="form-side" aria-label="What will be saved">
          <FormSection title="Subject" description="Shown in your results. It is the first line of your notes.">
            <p className={subject ? "form-read" : "form-read faint"}>{subject || "No subject yet"}</p>
          </FormSection>
          <FormSection title="Tracked links" description="Each link in your notes gets its own tracked version, so you can see who clicked.">
            {links.length === 0 ? (
              <p className="form-read faint">No links in your notes yet</p>
            ) : (
              <ol className="form-links">
                {links.map((l) => (
                  <li key={l}>
                    <span title={l}>{l.replace(/^https?:\/\//, "").replace(/\/$/, "")}</span>
                  </li>
                ))}
              </ol>
            )}
          </FormSection>
        </aside>
      </div>
    </FormModal>
  );
}
