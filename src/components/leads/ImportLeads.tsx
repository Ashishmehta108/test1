"use client";

import { useActionState, useState } from "react";
import { importLeads } from "@/app/lead-import";
import { FormModal } from "@/components/FormModal";
import type { ImportState } from "@/lib/leads";

const SAMPLE = "Email,Name,Company,Job title,Phone,Website,City,Country,Industry,Source,Tags,Notes\r\nasha@example.com,Asha Rao,Example Ltd,Founder,+91 98765 43210,example.com,Pune,India,Software,Event,\"warm, saas\",Met at a conference\r\nsam@sample.org,Sam Lee,Sample Co,Head of Sales,,sample.org,London,UK,Retail,Website,,\r\n";

function plural(n: number, one: string, many: string) {
  return `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;
}

function summary(r: ImportState): string[] {
  const out = [`Added ${plural(r.added ?? 0, "lead", "leads")}.`];
  if (r.duplicates) out.push(`${r.duplicates.toLocaleString("en-GB")} ${r.duplicates === 1 ? "was" : "were"} already in the list.`);
  const s = r.skipped ?? [];
  if (s.length) {
    const shown = s.slice(0, 20).join(", ");
    const more = s.length > 20 ? ` and ${s.length - 20} more` : "";
    out.push(`${plural(s.length, "row", "rows")} skipped because the email didn't look right (${s.length === 1 ? "row " : "rows "}${shown}${more}).`);
  }
  return out;
}

/** "Import CSV": add many leads at once from a file saved out of Google Sheets or Excel. */
export function ImportLeads({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const [result, action] = useActionState(importLeads, {} as ImportState);
  const [seen, setSeen] = useState<number | undefined>(undefined);
  const [key, setKey] = useState(0);

  // A result is shown until the person closes the window; a new opening starts clean.
  const showResult = result.done !== undefined && result.done !== seen;

  function close() {
    setOpen(false);
    if (result.done !== undefined) setSeen(result.done);
    setKey((k) => k + 1);
  }

  return (
    <>
      <button type="button" className={`a-btn ${className ?? "a-btn-ghost"}`.trim()} onClick={() => setOpen(true)}>
        Import CSV
      </button>
      {open && showResult ? (
        <ResultView result={result} onClose={close} />
      ) : (
        <FormModal
          key={key}
          open={open}
          onClose={close}
          title="Import leads"
          description="Upload a CSV file from Google Sheets or Excel. We need an email column; name, company and the rest are optional."
          action={action}
          submitLabel="Import"
          pendingText="Importing…"
          error={result.error}
        >
          <div className="form">
            <div className="field">
              <label htmlFor="lead-file">CSV file <span className="req" aria-hidden="true">*</span></label>
              <input id="lead-file" name="file" type="file" accept=".csv,text/csv" className="input" required />
            </div>
            <p className="small muted">
              Columns we understand: Email, Name (or First name and Last name), Company, Job title, Phone, Website, City, Country, Industry, Source, Tags, Notes. Anything else is ignored. Emails already in the list are skipped.
            </p>
            <p className="small">
              <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(SAMPLE)}`} download="sample-leads.csv">Download a sample file</a>
            </p>
          </div>
        </FormModal>
      )}
    </>
  );
}

function ResultView({ result, onClose }: { result: ImportState; onClose: () => void }) {
  return (
    <dialog className="modal modal-md" ref={(d) => { if (d && !d.open) d.showModal(); }} onClose={onClose}>
      <div className="modal-form">
        <header className="modal-head">
          <div className="modal-titles"><h2>Import finished</h2></div>
        </header>
        <div className="modal-body">
          {summary(result).map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
        <footer className="modal-foot">
          <button type="button" className="a-btn a-c-green" onClick={onClose} autoFocus>Done</button>
        </footer>
      </div>
    </dialog>
  );
}
