"use client";

import { useEffect, useRef, useState } from "react";
import { Announce } from "@/components/celebrate/parts";

/**
 * Copies rich content (HTML) so that pasting into Gmail inserts a real picture or
 * a real clickable link, not code. Falls back to selecting a hidden element and
 * using the browser's copy command where the Clipboard API can't write HTML.
 */
async function copyRich(html: string, plain: string) {
  try {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([plain], { type: "text/plain" }),
        }),
      ]);
      return true;
    }
  } catch {
    /* fall through */
  }
  const holder = document.createElement("div");
  holder.contentEditable = "true";
  holder.innerHTML = html;
  Object.assign(holder.style, { position: "fixed", left: "-9999px", top: "0", opacity: "0" });
  document.body.appendChild(holder);
  const range = document.createRange();
  range.selectNodeContents(holder);
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
  const ok = document.execCommand("copy");
  sel?.removeAllRanges();
  holder.remove();
  return ok;
}

/**
 * Every press plays the feedback again: the clipboard flips to a check at once (before the browser has finished
 * copying), a "Copied" pill slides out and fades, and pressing again while it shows gives the check a small pop.
 * If the copy fails, the check is taken back and the button says so.
 */
function useCopied(onDone?: () => void) {
  const [s, setS] = useState({ on: false, failed: false, n: 0, pop: 0 });
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const run = async (fn: () => Promise<boolean>) => {
    window.clearTimeout(timer.current);
    setS((x) => ({ on: true, failed: false, n: x.n + 1, pop: x.on ? (x.pop === 1 ? 2 : 1) : 0 }));
    timer.current = window.setTimeout(() => setS((x) => ({ ...x, on: false })), 1700);
    const ok = await fn().catch(() => false);
    if (ok) {
      onDone?.();
      return;
    }
    window.clearTimeout(timer.current);
    setS((x) => ({ ...x, on: false, failed: true }));
    timer.current = window.setTimeout(() => setS((x) => ({ ...x, failed: false })), 2200);
  };
  return [s, run] as const;
}

type CopyState = { on: boolean; failed: boolean; n: number; pop: number };

/** The clipboard that flips to a check, with the "Copied" pill and the spoken confirmation. */
function CopyFace({ s, label, failedLabel, up, said }: { s: CopyState; label: string; failedLabel?: string; up?: boolean; said: string }) {
  return (
    <>
      <span className="sm-copy-icon tt-copy-icon" aria-hidden="true">
        <svg className="sm-copy-clip" viewBox="0 0 24 24" width="20" height="20" focusable="false">
          <rect x="5" y="4.5" width="14" height="16.5" rx="3" fill="none" stroke="currentColor" strokeWidth="2.2" />
          <rect x="8.5" y="2.5" width="7" height="4" rx="1.6" fill="currentColor" />
        </svg>
        <svg className={`sm-copy-tick${s.pop ? ` sm-pop-${s.pop}` : ""}`} viewBox="0 0 24 24" width="20" height="20" focusable="false">
          <path d="M5 12.5l4.5 4.5L19 7" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      {s.failed && failedLabel ? failedLabel : label}
      {s.on && (
        <span className={`sm-pill${up ? " tt-pill-up" : ""}`} key={s.n} aria-hidden="true">
          Copied
        </span>
      )}
      {s.on && <Announce key={s.n} text={said} delay={0} />}
    </>
  );
}

const escape = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function CopyPictureButton({ src, primary = true, onCopied }: { src: string; primary?: boolean; onCopied?: () => void }) {
  const [s, run] = useCopied(onCopied);
  const html = `<img src="${escape(src)}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0;">`;
  return (
    <button
      type="button"
      className={`btn sm-copy tt-copy ${s.on ? "done" : primary ? "btn-primary" : ""}`}
      data-on={s.on ? "" : undefined}
      onClick={() => run(() => copyRich(html, " "))}
    >
      <CopyFace s={s} label="Copy tracking picture" failedLabel="Couldn't copy. Try again" said="Tracking picture copied. Now paste it in Gmail." />
    </button>
  );
}

/** A box you can paste into, to confirm the tracking picture really is on your clipboard. */
export function PasteCheck({ onOk }: { onOk?: () => void } = {}) {
  const [result, setResult] = useState<"idle" | "ok" | "wrong">("idle");
  return (
    <div
      className={`paste-check ${result}`}
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-label="Paste here to check"
      tabIndex={0}
      onPaste={(e) => {
        e.preventDefault();
        const html = e.clipboardData.getData("text/html");
        const ok = /\/o\/[0-9A-Za-z]{22}\.gif/.test(html);
        setResult(ok ? "ok" : "wrong");
        if (ok) onOk?.();
      }}
      onKeyDown={(e) => {
        if (!(e.metaKey || e.ctrlKey)) e.preventDefault();
      }}
    >
      {result === "ok"
        ? "The tracking picture is copied. Paste it into Gmail the same way."
        : result === "wrong"
          ? "That isn't the tracking picture. Click “Copy tracking picture” first, then paste again."
          : "Not sure it copied? Click in this box and paste (⌘V or Ctrl+V) to check."}
    </div>
  );
}

export function CopyLinkButton({ trackedUrl, originalUrl }: { trackedUrl: string; originalUrl: string }) {
  const [s, run] = useCopied();
  const shown = originalUrl.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const html = `<a href="${escape(trackedUrl)}">${escape(shown)}</a>`;
  return (
    <button
      type="button"
      className={`btn btn-sm sm-copy tt-copy ${s.on ? "done" : ""}`}
      data-on={s.on ? "" : undefined}
      aria-label={`Copy link to ${shown}`}
      onClick={() => run(() => copyRich(html, trackedUrl))}
    >
      <CopyFace s={s} label="Copy link" failedLabel="Try again" up said={`Link to ${shown} copied`} />
    </button>
  );
}

export function CopyTextButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [s, run] = useCopied();
  return (
    <button
      type="button"
      className={`btn btn-sm sm-copy tt-copy ${s.on ? "done" : ""}`}
      data-on={s.on ? "" : undefined}
      onClick={() =>
        run(async () => {
          await navigator.clipboard.writeText(text);
          return true;
        })
      }
    >
      <CopyFace s={s} label={label} failedLabel="Try again" up said="Copied" />
    </button>
  );
}
