"use client";

import { journalDetailsText } from "@/lib/derive";
import type { Journal } from "@/lib/types";
import { CopyButton, CopyIconButton } from "./ui";

/** Small copy icon placed next to a journal's name. Copies name, ISSN, Scopus, WoS, APC and APC coverage. */
export function JournalCopyButton({ journal }: { journal: Journal | undefined }) {
  return <CopyIconButton text={journalDetailsText(journal)} title="Copy journal details" />;
}

/** Labelled version for the journal's own page. */
export function JournalCopyDetailsButton({ journal }: { journal: Journal }) {
  return <CopyButton text={journalDetailsText(journal)} label="Copy details" />;
}
