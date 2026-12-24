"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/client";
import { PIPELINE_ORDER } from "@/lib/derive";
import type { Stage } from "@/lib/types";
import { STAGE_LABELS } from "@/lib/types";
import { StageBadge } from "./stage";
import { CopyIconButton } from "./ui";

export interface ProjectRow {
  id: string;
  serial: string;
  archived: boolean;
  canManage: boolean;
  title: string;
  keywords: string;
  stage: Stage;
  reason?: "new" | "resubmit";
  journal: string;
  journalCopy: string;
  trackingUrl: string;
  authors: string[];
  owner: string;
  openTasks: number;
  updatedAt: string;
  createdAt: string;
}

type View = Stage | "all" | "archived";

const SORTS = {
  edited: "Last edited",
  added: "Newest added",
  addedOld: "Oldest added",
  name: "Title (A to Z)",
  serial: "Serial no.",
  stage: "Stage",
} as const;
type Sort = keyof typeof SORTS;
const SORT_KEY = "rm_projects_sort";

const byText = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

function sortRows(rows: ProjectRow[], sort: Sort): ProjectRow[] {
  const out = [...rows];
  const edited = (a: ProjectRow, b: ProjectRow) => b.updatedAt.localeCompare(a.updatedAt);
  switch (sort) {
    case "added":
      return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    case "addedOld":
      return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    case "name":
      return out.sort((a, b) => byText(a.title || "\uffff", b.title || "\uffff") || edited(a, b));
    case "serial":
      // Papers without a number go last.
      return out.sort((a, b) => (!a.serial ? 1 : 0) - (!b.serial ? 1 : 0) || byText(a.serial, b.serial) || edited(a, b));
    case "stage":
      return out.sort((a, b) => PIPELINE_ORDER.indexOf(a.stage) - PIPELINE_ORDER.indexOf(b.stage) || edited(a, b));
    default:
      return out.sort(edited);
  }
}

export function ProjectList({ rows, initialView = "all" }: { rows: ProjectRow[]; initialView?: View }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [view, setView] = useState<View>(initialView);
  const [sort, setSort] = useState<Sort>("edited");
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const archivedCount = rows.filter((r) => r.archived).length;

  // Remember the chosen order in this browser.
  useEffect(() => {
    try {
      const saved = localStorage.getItem(SORT_KEY);
      if (saved && saved in SORTS) setSort(saved as Sort);
    } catch {
      /* storage not available */
    }
  }, []);
  const changeSort = (s: Sort) => {
    setSort(s);
    try {
      localStorage.setItem(SORT_KEY, s);
    } catch {
      /* storage not available */
    }
  };

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase().replace(/^#/, "");
    const matching = rows.filter(
      (r) =>
        (view === "archived" ? r.archived : !r.archived && (view === "all" || r.stage === view)) &&
        (!t || r.serial.toLowerCase() === t || [r.title, r.keywords, r.journal, ...r.authors].join(" ").toLowerCase().includes(t))
    );
    return sortRows(matching, sort);
  }, [rows, q, view, sort]);

  const setArchived = async (r: ProjectRow, archived: boolean) => {
    setBusyId(r.id);
    setError("");
    try {
      await api(`/api/projects/${r.id}`, "PATCH", { archived });
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyId("");
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 items-center gap-2 sm:flex sm:flex-wrap sm:gap-3">
        <input
          className="input col-span-2 sm:max-w-xs"
          placeholder="Search no., title, keyword, author, journal"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Search projects"
        />
        <select className="select sm:max-w-[14rem]" value={view} onChange={(e) => setView(e.target.value as View)} aria-label="Stage">
          <option value="all">All stages</option>
          {PIPELINE_ORDER.map((s) => (
            <option key={s} value={s}>
              {STAGE_LABELS[s]}
            </option>
          ))}
          <option value="archived">Archived ({archivedCount})</option>
        </select>
        <select className="select sm:max-w-[13rem]" value={sort} onChange={(e) => changeSort(e.target.value as Sort)} aria-label="Sort projects">
          {(Object.keys(SORTS) as Sort[]).map((s) => (
            <option key={s} value={s}>
              Sort: {SORTS[s]}
            </option>
          ))}
        </select>
        <span className="col-span-2 text-sm text-muted">{shown.length} shown</span>
      </div>
      {view === "archived" && (
        <p className="text-sm text-muted">Archived papers are not counted on the dashboard, in the pipeline, or in author and journal totals.</p>
      )}
      {error && <p className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}
      <div className="panel overflow-x-auto">
        {shown.length === 0 ? (
          <p className="empty">
            {rows.length === 0 ? (
              <>
                No projects yet.{" "}
                <Link className="link" href="/projects/new">
                  Start your first one
                </Link>
                .
              </>
            ) : view === "archived" ? (
              "No archived papers."
            ) : (
              "No projects match this search."
            )}
          </p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th className="hidden w-16 sm:table-cell">No.</th>
                <th>Title</th>
                <th className="hidden sm:table-cell">Stage</th>
                <th className="hidden md:table-cell">Authors</th>
                <th className="hidden text-right sm:table-cell">Tasks</th>
                <th className="w-20" aria-label="Archive" />
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id}>
                  <td className="tabular hidden whitespace-nowrap text-muted sm:table-cell">{r.serial}</td>
                  <td className="max-w-md">
                    {r.serial && <span className="tabular mr-1 text-xs text-muted sm:hidden">#{r.serial}</span>}
                    <Link className="link font-medium" href={`/projects/${r.id}`}>
                      {r.title || "Untitled project"}
                    </Link>
                    {r.journal && (
                      <div className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-muted">
                        {r.journal}
                        <CopyIconButton text={r.journalCopy} title="Copy journal details" />
                        {r.trackingUrl && (
                          <a className="link font-medium" href={r.trackingUrl} target="_blank" rel="noreferrer" title={r.trackingUrl}>
                            Track ↗
                          </a>
                        )}
                      </div>
                    )}
                    <div className="mt-1.5 sm:hidden">
                      <StageBadge stage={r.stage} reason={r.reason} />
                    </div>
                  </td>
                  <td className="hidden sm:table-cell">
                    <StageBadge stage={r.stage} reason={r.reason} />
                  </td>
                  <td className="hidden text-sm text-muted md:table-cell">{r.authors.join(", ") || "—"}</td>
                  <td className="tabular hidden text-right sm:table-cell">{r.openTasks || ""}</td>
                  <td className="text-right">
                    {r.canManage && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm text-xs"
                        disabled={busyId === r.id}
                        title={r.archived ? "Bring back into the counts" : "Move to archive (not counted anywhere)"}
                        onClick={() => setArchived(r, !r.archived)}
                      >
                        {busyId === r.id ? "…" : r.archived ? "Restore" : "Archive"}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
