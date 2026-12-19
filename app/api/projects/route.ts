import { body, fail, json, withUser } from "@/lib/api";
import { createProject, ProjectError } from "@/lib/projects";

export const POST = withUser(async (req, user) => {
  const b = await body(req);
  try {
    const project = await createProject(b, user);
    return json(project, 201);
  } catch (e) {
    if (e instanceof ProjectError) return fail(e.message, e.status);
    throw e;
  }
});
