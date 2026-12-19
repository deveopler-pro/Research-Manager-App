"use client";

import Link from "next/link";
import { JournalCopyButton } from "../JournalCopy";
import { useState } from "react";
import { journalLabel } from "@/lib/derive";
import { JournalForm, blankJournal } from "../JournalForm";
import { Dialog } from "../ui";
import type { SectionProps } from "./types";

/** The journal you plan to submit to next. Can be set before any submission exists. */
export function TargetJournalField({ project, save, journals, setJournals }: SectionProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(project.targetJournalId);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const current = journals.find((j) => j.id === project.targetJournalId);
  const sorted = [...journals].sort((a, b) => a.name.localeCompare(b.name));

  const store = async (id: string) => {
    setBusy(true);
    setError("");
    try {
      await save({ targetJournalId: id });
      setEditing(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="field-label !mb-0">Target journal</span>
        {!editing && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setDraft(project.targetJournalId);
              setEditing(true);
            }}
          >
            {current ? "Change" : "Add"}
          </button>
        )}
      </div>
      {editing ? (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <select className="select max-w-md" value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Target journal">
              <option value="">No target journal</option>
              {sorted.map((j) => (
                <option key={j.id} value={j.id}>
                  {journalLabel(j)}
                  {j.scopusQuartile ? `, ${j.scopusQuartile}` : ""}
                </option>
              ))}
            </select>
            <button type="button" className="btn btn-sm" onClick={() => setAdding(true)}>
              New journal
            </button>
          </div>
          <p className="text-xs text-muted">The journal you plan to submit to. It is filled in for you when you record the submission.</p>
          {error && <p className="text-sm text-danger">{error}</p>}
          <div className="flex gap-2">
            <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => store(draft)}>
              {busy ? "Saving…" : "Save"}
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : current ? (
        <span className="inline-flex items-center gap-1">
          <Link href={`/journals/${current.id}`} className="link">
            {journalLabel(current)}
            {current.scopusQuartile ? <span className="text-muted">, {current.scopusQuartile}</span> : null}
          </Link>
          <JournalCopyButton journal={current} />
        </span>
      ) : (
        <p className="text-sm text-faint italic">No target journal yet</p>
      )}

      <Dialog open={adding} title="New journal" onClose={() => setAdding(false)} wide>
        {adding && (
          <JournalForm
            initial={blankJournal()}
            onCancel={() => setAdding(false)}
            onUseExisting={(j) => {
              setDraft(j.id);
              setAdding(false);
            }}
            onSaved={(j) => {
              setJournals((prev) => [...prev, j]);
              setDraft(j.id);
              setAdding(false);
            }}
          />
        )}
      </Dialog>
    </div>
  );
}
