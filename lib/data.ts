import "server-only";
import { visibleProjects } from "./api";
import { publicUser, requirePageUser } from "./auth";
import { assignSerials, normAuthor, normJournal, normProject } from "./model";
import { mutate, readEverything } from "./store";

/** Everything a page needs, limited to what the signed-in user may see. */
export async function loadData() {
  const user = await requirePageUser();
  let all = await readEverything();
  // One-time upgrade: papers saved before serial numbers existed get one (oldest = 1).
  if (all.projects.some((p) => !(Number(p.serial) > 0))) {
    await mutate("projects", (items) => {
      assignSerials(items);
    });
    all = await readEverything();
  }
  const visible = visibleProjects(all.projects.map(normProject), user);
  return {
    me: publicUser(user),
    users: all.users.map(publicUser),
    authors: all.authors.map((a) => ({ ...normAuthor(a, a), updatedAt: a.updatedAt })),
    journals: all.journals.map((j) => ({ ...normJournal(j, j), updatedAt: j.updatedAt })),
    // Archived papers are kept out of `projects`, so no count, list or statistic includes them.
    projects: visible.filter((p) => !p.archived),
    archivedProjects: visible.filter((p) => p.archived),
  };
}

export type PageData = Awaited<ReturnType<typeof loadData>>;
