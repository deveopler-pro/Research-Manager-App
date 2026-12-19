import { body, canManage, fail, json, withUser } from "@/lib/api";
import { normProject } from "@/lib/model";
import { ProjectError, updateProject } from "@/lib/projects";
import { mutate } from "@/lib/store";

type Ctx = { params: Promise<{ id: string }> };

// Save one or more sections of a project. Only the sections sent are replaced.
export const PATCH = withUser<Ctx>(async (req, user, { params }) => {
  const { id } = await params;
  const b = await body(req);
  try {
    return json(await updateProject(id, b, user));
  } catch (e) {
    if (e instanceof ProjectError) return fail(e.message, e.status);
    throw e;
  }
});

export const DELETE = withUser<Ctx>(async (_req, user, { params }) => {
  const { id } = await params;
  const result = await mutate("projects", (items) => {
    const i = items.findIndex((p) => p.id === id);
    if (i < 0) return "missing";
    if (!canManage(normProject(items[i]), user)) return "forbidden";
    items.splice(i, 1);
    return "ok";
  });
  if (result === "missing") return fail("Project not found.", 404);
  if (result === "forbidden") return fail("Only the project owner or an admin can delete it.", 403);
  return json({ ok: true });
});
