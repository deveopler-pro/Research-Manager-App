import "server-only";
import { canManage, canSee } from "./api";
import { normProject, PROJECT_EDITABLE, sameSerial } from "./model";
import { mutate } from "./store";
import type { Project, User } from "./types";

// Create and update papers. Used by the website's API routes and by the Claude connector,
// so both follow exactly the same rules.

export class ProjectError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

function serialTaken(items: Project[], serial: string, exceptId?: string) {
  return serial !== "" && items.some((p) => p.id !== exceptId && sameSerial(p.serial, serial));
}

/** Add a new paper. The serial number is only set if one is given. */
export async function createProject(fields: Record<string, unknown>, user: User): Promise<Project> {
  const now = new Date().toISOString();
  const project = normProject({
    serial: fields.serial,
    title: fields.title,
    abstract: fields.abstract,
    keywords: fields.keywords,
    notes: fields.notes,
    targetJournalId: fields.targetJournalId,
    ownerId: user.id,
    createdAt: now,
    updatedAt: now,
  });
  return mutate("projects", (items) => {
    if (serialTaken(items, project.serial))
      throw new ProjectError(`Serial no. ${project.serial} is already used by another paper.`, 409);
    items.push(project);
    return project;
  });
}

/** Replace the given sections of a paper. Sections not in `patch` stay as they are. */
export async function updateProject(id: string, patch: Record<string, unknown>, user: User): Promise<Project> {
  return mutate("projects", (items) => {
    const i = items.findIndex((p) => p.id === id);
    if (i < 0) throw new ProjectError("Project not found.", 404);
    const current = normProject(items[i]);
    if (!canSee(current, user)) throw new ProjectError("You do not have access to this project.", 403);
    const merged: Record<string, unknown> = { ...current };
    for (const key of PROJECT_EDITABLE) {
      if (!(key in patch)) continue;
      if ((key === "contributorIds" || key === "archived") && !canManage(current, user)) continue;
      merged[key] = patch[key];
    }
    const now = new Date().toISOString();
    merged.updatedAt = now;
    if (merged.archived === true && !current.archived) merged.archivedAt = now;
    const next: Project = normProject(merged);
    if (next.serial !== current.serial && serialTaken(items, next.serial, id))
      throw new ProjectError(`Serial no. ${next.serial} is already used by another paper.`, 409);
    next.ownerId = current.ownerId;
    next.createdAt = current.createdAt;
    items[i] = next;
    return next;
  });
}
