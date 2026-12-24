import Link from "next/link";
import { ProjectList } from "@/components/ProjectList";
import { loadData } from "@/lib/data";
import { authorName, journalDetailsText, journalLabel, projectStage, trackingLink } from "@/lib/derive";

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { view } = await searchParams;
  const { projects, archivedProjects, authors, journals, users, me } = await loadData();
  const authorById = new Map(authors.map((a) => [a.id, a]));
  const journalById = new Map(journals.map((j) => [j.id, j]));
  const userById = new Map(users.map((u) => [u.id, u]));

  const rows = [...projects, ...archivedProjects]
    .map((p) => {
      const st = projectStage(p);
      const target = st.stage === "needs-decision" && p.targetJournalId ? journalById.get(p.targetJournalId) : undefined;
      return {
        id: p.id,
        serial: p.serial,
        archived: p.archived,
        canManage: me.role === "admin" || p.ownerId === me.id,
        title: p.title,
        keywords: p.keywords,
        stage: st.stage,
        reason: st.reason,
        trackingUrl: st.submission && st.stage !== "published" ? trackingLink(st.submission, journalById.get(st.submission.journalId)) : "",
        journalCopy: journalDetailsText(st.submission ? journalById.get(st.submission.journalId) : target),
        journal: st.submission
          ? journalLabel(journalById.get(st.submission.journalId))
          : target
            ? `Target: ${journalLabel(target)}`
            : "",
        authors: p.authors.map((a) => authorName(authorById.get(a.authorId))),
        owner: userById.get(p.ownerId)?.displayName ?? "",
        openTasks: p.tasks.filter((t) => t.status === "open").length,
        updatedAt: p.updatedAt,
        createdAt: p.createdAt,
      };
    });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-semibold">Projects</h1>
          <p className="mt-1 text-muted">Every paper you own or contribute to.</p>
        </div>
        <Link href="/projects/new" className="btn btn-primary btn-sm">
          New project
        </Link>
      </div>
      <ProjectList rows={rows} initialView={view === "archived" ? "archived" : "all"} />
    </div>
  );
}
