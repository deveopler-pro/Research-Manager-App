"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { api } from "@/lib/client";
import { PIPELINE_ORDER } from "@/lib/derive";
import type { Stage } from "@/lib/types";
import { STAGE_LABELS } from "@/lib/types";
import { StageBadge } from "./stage";

export interface ProjectRow {
  id: string;
  serial: number;
  archived: boolean;
  canManage: boolean;
  title: string;
  keywords: string;
  stage: Stage;
  reason?: "new" | "resubmit";
  journal: string;
  authors: string[];
  owner: string;
  openTasks: number;
  updatedAt: string;
}

type View = Stage | "all" | "archived";

export function ProjectList({ rows, initialView = "all" }: { rows: ProjectRow[]; initialView?: View }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [view, setView] = useState<View>(initialView);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const archivedCount = rows.filter((r) => r.archived).length;

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase().replace(/^#/, "");
    return rows.filter(
      (r) =>
        (view === "archived" ? r.archived : !r.archived && (view === "all" || r.stage === view)) &&
        (!t || String(r.serial) === t || [r.title, r.keywords, r.journal, ...r.authors].join(" ").toLowerCase().includes(t))
    );
  }, [rows, q, view]);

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
      <div className="flex flex-wrap items-center gap-3">
        <input
          className="input max-w-xs"
          placeholder="Search no., title, keyword, author, journal"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Search projects"
        />
        <select className="select max-w-[14rem]" value={view} onChange={(e) => setView(e.target.value as View)} aria-label="Stage">
          <option value="all">All stages</option>
          {PIPELINE_ORDER.map((s) => (
            <option key={s} value={s}>
              {STAGE_LABELS[s]}
            </option>
          ))}
          <option value="archived">Archived ({archivedCount})</option>
        </select>
        <span className="text-sm text-muted">{shown.length} shown</span>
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
                <th className="w-12">No.</th>
                <th>Title</th>
                <th>Stage</th>
                <th>Authors</th>
                <th className="text-right">Tasks</th>
                <th className="w-20" aria-label="Archive" />
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id}>
                  <td className="tabular text-muted">{r.serial || ""}</td>
                  <td className="max-w-md">
                    <Link className="link font-medium" href={`/projects/${r.id}`}>
                      {r.title || "Untitled project"}
                    </Link>
                    {r.journal && <div className="mt-0.5 text-xs text-muted">{r.journal}</div>}
                  </td>
                  <td>
                    <StageBadge stage={r.stage} reason={r.reason} />
                  </td>
                  <td className="text-sm text-muted">{r.authors.join(", ") || "—"}</td>
                  <td className="tabular text-right">{r.openTasks || ""}</td>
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
