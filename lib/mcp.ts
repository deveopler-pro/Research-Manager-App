import "server-only";
import { createHash, timingSafeEqual } from "crypto";
import { visibleProjects } from "./api";
import {
  authorName,
  journalDetailsText,
  journalLabel,
  poolSummary,
  projectStage,
  sortedSubmissions,
  submissionStage,
  today,
  trackingLink,
} from "./derive";
import { newId, normAuthor, normJournal, normProject, sameSerial } from "./model";
import { createProject, ProjectError, updateProject } from "./projects";
import { mutate, readAll, readEverything } from "./store";
import type { Author, EventType, Journal, Project, Stage, Submission, User } from "./types";
import { CREDIT_ROLES, EVENT_LABELS, STAGE_LABELS } from "./types";

// The Claude connector (MCP server). Claude calls these tools to read and change the data,
// using the same rules as the website. Nothing here can delete a paper, author or journal.

/* eslint-disable @typescript-eslint/no-explicit-any */
type Args = Record<string, any>;

export class ToolError extends Error {}

/* ---------------- access ---------------- */

/** Is the key in the connector URL the one set in Vercel (MCP_SECRET)? */
export function keyIsValid(key: string): boolean {
  const secret = (process.env.MCP_SECRET || "").trim();
  if (secret.length < 24 || !key) return false;
  const a = createHash("sha256").update(key).digest();
  const b = createHash("sha256").update(secret).digest();
  return timingSafeEqual(a, b);
}

/** The account the connector acts as: MCP_USERNAME if set, otherwise the first admin. */
async function actingUser(): Promise<User> {
  const users = await readAll("users");
  const wanted = (process.env.MCP_USERNAME || "").trim().toLowerCase();
  const user = wanted
    ? users.find((u) => u.username.toLowerCase() === wanted)
    : users.find((u) => u.role === "admin");
  if (!user) throw new ToolError(wanted ? `No account called "${wanted}" (check MCP_USERNAME in Vercel).` : "No admin account exists yet.");
  return user;
}

/* ---------------- finding things by id, number or name ---------------- */

const low = (v: unknown) => String(v ?? "").trim().toLowerCase();

function pickOne<T>(what: string, ref: string, items: T[], label: (x: T) => string, tests: ((x: T) => boolean)[]): T {
  for (const test of tests) {
    const hits = items.filter(test);
    if (hits.length === 1) return hits[0];
    if (hits.length > 1)
      throw new ToolError(
        `"${ref}" matches ${hits.length} ${what}s: ${hits.slice(0, 8).map(label).join(" | ")}. Use the id instead.`
      );
  }
  throw new ToolError(`No ${what} found for "${ref}".`);
}

function findProject(projects: Project[], ref: unknown): Project {
  const r = String(ref ?? "").trim();
  if (!r) throw new ToolError("Say which paper (its id, serial no. or part of its title).");
  const t = low(r).replace(/^#/, "");
  return pickOne("paper", r, projects, (p) => `${p.id} ${p.serial ? `#${p.serial} ` : ""}${p.title}`, [
    (p) => p.id === r,
    (p) => sameSerial(p.serial, r),
    (p) => low(p.title) === t,
    (p) => low(p.title).includes(t),
  ]);
}

function findJournal(journals: Journal[], ref: unknown): Journal {
  const r = String(ref ?? "").trim();
  if (!r) throw new ToolError("Say which journal (its id, short name or name).");
  const t = low(r);
  return pickOne("journal", r, journals, (j) => `${j.id} ${journalLabel(j)}`, [
    (j) => j.id === r,
    (j) => low(j.alias) === t || low(j.name) === t,
    (j) => low(j.name).includes(t) || (!!j.alias && low(j.alias).includes(t)),
  ]);
}

function findAuthor(authors: Author[], ref: unknown): Author {
  const r = String(ref ?? "").trim();
  if (!r) throw new ToolError("Say which author (id, email or name).");
  const t = low(r);
  return pickOne("author", r, authors, (a) => `${a.id} ${authorName(a)} <${a.email}>`, [
    (a) => a.id === r,
    (a) => !!a.email && (a.email === t || a.altEmail === t),
    (a) => low(a.fullName) === t,
    (a) => low(a.fullName).includes(t) || low([a.givenName, a.familyName].join(" ")).includes(t),
  ]);
}

function findSubmission(p: Project, journals: Journal[], ref: unknown): Submission {
  const subs = sortedSubmissions(p);
  if (!subs.length) throw new ToolError("This paper has no journal submissions yet. Use add_submission first.");
  const r = String(ref ?? "").trim();
  if (!r) return subs.find((s) => submissionStage(s) !== "closed") ?? subs[0]; // the active one, else newest
  const byId = subs.find((s) => s.id === r || (s.manuscriptId && low(s.manuscriptId) === low(r)));
  if (byId) return byId;
  const j = findJournal(journals, r);
  const hit = subs.find((s) => s.journalId === j.id);
  if (!hit) throw new ToolError(`This paper was never submitted to ${journalLabel(j)}.`);
  return hit;
}

/* ---------------- how records are shown to Claude ---------------- */

async function context(user: User) {
  const all = await readEverything();
  const projects = visibleProjects(all.projects.map(normProject), user);
  const authors = all.authors.map((a) => normAuthor(a, a));
  const journals = all.journals.map((j) => normJournal(j, j));
  return { projects, authors, journals };
}

type Ctx = Awaited<ReturnType<typeof context>>;

function projectRow(p: Project, c: Ctx) {
  const st = projectStage(p);
  const j = st.submission ? c.journals.find((x) => x.id === st.submission!.journalId) : undefined;
  const target = c.journals.find((x) => x.id === p.targetJournalId);
  return {
    id: p.id,
    serial: p.serial,
    title: p.title,
    stage: STAGE_LABELS[st.stage],
    journal: j ? journalLabel(j) : "",
    trackingUrl: st.submission ? trackingLink(st.submission, j) : "",
    targetJournal: target ? journalLabel(target) : "",
    authors: p.authors.map((a) => authorName(c.authors.find((x) => x.id === a.authorId))),
    openTasks: p.tasks.filter((t) => t.status === "open").length,
    archived: p.archived,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

function projectFull(p: Project, c: Ctx) {
  const authorById = new Map(c.authors.map((a) => [a.id, a]));
  const journalById = new Map(c.journals.map((j) => [j.id, j]));
  const pool = poolSummary(p);
  return {
    ...projectRow(p, c),
    abstract: p.abstract,
    keywords: p.keywords,
    notes: p.notes,
    targetJournalId: p.targetJournalId,
    authors: p.authors.map((pa, i) => {
      const a = authorById.get(pa.authorId);
      return {
        position: i + 1,
        authorId: pa.authorId,
        name: authorName(a),
        email: a?.email ?? "",
        affiliations: (a?.affiliations ?? [])
          .filter((af) => pa.affiliationIds.includes(af.id))
          .map((af) => [af.department, af.institution, af.country].filter(Boolean).join(", ")),
        corresponding: pa.corresponding,
        equalContribution: pa.equalContribution,
        creditRoles: pa.creditRoles,
        note: pa.note,
      };
    }),
    submissions: sortedSubmissions(p).map((s) => ({
      submissionId: s.id,
      journal: journalLabel(journalById.get(s.journalId)),
      journalId: s.journalId,
      status: submissionStage(s),
      manuscriptId: s.manuscriptId,
      doi: s.doi,
      articleUrl: s.articleUrl,
      trackingUrl: s.trackingUrl,
      trackingLink: trackingLink(s, journalById.get(s.journalId)),
      notes: s.notes,
      events: s.events.map((e) => ({ eventId: e.id, type: e.type, label: EVENT_LABELS[e.type], date: e.date, note: e.note })),
    })),
    tasks: p.tasks,
    fundingStatements: p.fundingStatements.map((f) => ({
      ...f,
      recipients: f.recipientAuthorIds.map((id) => authorName(authorById.get(id))),
    })),
    fundingPool: {
      currency: p.pool.currency,
      summary: pool,
      contributions: p.pool.contributions.map((x) => ({ ...x, author: authorName(authorById.get(x.authorId)) })),
      payments: p.pool.payments,
    },
  };
}

const authorBrief = (a: Author) => ({
  id: a.id,
  name: authorName(a),
  title: a.title,
  designation: a.designation,
  email: a.email,
  orcid: a.orcid,
  affiliations: a.affiliations.map((af) => ({ id: af.id, text: [af.department, af.institution, af.city, af.country].filter(Boolean).join(", ") })),
});

/* ---------------- tools ---------------- */

const str = { type: "string" } as const;
const PROJECT_REF = { type: "string", description: "The paper: its id, its serial no., or a unique part of its title." };
const STAGES = Object.keys(STAGE_LABELS) as Stage[];
const EVENTS = Object.keys(EVENT_LABELS) as EventType[];
const DATE = { type: "string", description: "YYYY-MM-DD. Defaults to today." };

const AUTHOR_FIELDS = {
  fullName: str,
  givenName: str,
  familyName: str,
  title: { type: "string", description: "Dr., Prof., Mr., Ms." },
  designation: { type: "string", description: "e.g. Lecturer, Assistant Professor, PhD Student" },
  email: str,
  altEmail: str,
  orcid: str,
  phone: str,
  scopusId: str,
  googleScholar: str,
  website: str,
  notes: str,
  affiliations: {
    type: "array",
    description: "Replaces the whole list. Keep each existing affiliation's id when editing it.",
    items: {
      type: "object",
      properties: { id: str, department: str, institution: str, city: str, postalCode: str, country: str },
    },
  },
};

const JOURNAL_FIELDS = {
  name: str,
  alias: { type: "string", description: "Short name, e.g. JCBI" },
  publisher: str,
  issnPrint: str,
  issnOnline: str,
  scopusQuartile: { type: "string", description: "Q1 to Q4, or empty" },
  jcrQuartile: str,
  wosIndex: { type: "string", enum: ["", "SCIE", "SSCI", "AHCI", "ESCI"], description: "Web of Science collection, empty if not in WoS." },
  impactFactor: { type: "string", description: 'JCR impact factor only if the journal is in SCIE; otherwise write "Emerging".' },
  citeScore: str,
  url: str,
  scimagoUrl: str,
  submissionUrl: str,
  apcAmount: str,
  apcCurrency: str,
  apcCoverage: { type: "string", description: 'Who covers the APC: a library\'s name, "Hybrid", or empty if the authors pay.' },
  hasWordTemplate: { type: "boolean" },
  hasLatexTemplate: { type: "boolean" },
  wordTemplateUrl: str,
  latexTemplateUrl: str,
  notes: str,
};

interface Tool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  readOnly?: boolean;
  run: (args: Args, user: User) => Promise<unknown>;
}

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required });

const TOOLS: Tool[] = [
  {
    name: "find_projects",
    description:
      "List papers with their id, serial no., stage, journal and authors. Filter by text (title, keyword, author, journal or serial no.) or stage. Use this first to find a paper.",
    readOnly: true,
    inputSchema: obj({
      query: str,
      stage: { type: "string", enum: STAGES },
      include_archived: { type: "boolean", description: "Default false." },
      sort: { type: "string", enum: ["edited", "added", "title", "serial"], description: "Default: last edited first." },
      limit: { type: "number", description: "Default 50." },
    }),
    async run(a, user) {
      const c = await context(user);
      const t = low(a.query).replace(/^#/, "");
      let rows = c.projects
        .filter((p) => (a.include_archived ? true : !p.archived))
        .filter((p) => !a.stage || projectStage(p).stage === a.stage)
        .map((p) => projectRow(p, c))
        .filter((r) => !t || low(r.serial) === t || low([r.title, r.journal, r.targetJournal, ...r.authors].join(" ")).includes(t) || low(c.projects.find((p) => p.id === r.id)?.keywords).includes(t));
      const by = (x: string, y: string) => x.localeCompare(y, undefined, { numeric: true, sensitivity: "base" });
      if (a.sort === "added") rows.sort((x, y) => y.createdAt.localeCompare(x.createdAt));
      else if (a.sort === "title") rows.sort((x, y) => by(x.title, y.title));
      else if (a.sort === "serial") rows.sort((x, y) => (!x.serial ? 1 : 0) - (!y.serial ? 1 : 0) || by(x.serial, y.serial));
      else rows.sort((x, y) => y.updatedAt.localeCompare(x.updatedAt));
      const total = rows.length;
      rows = rows.slice(0, Math.max(1, Math.min(500, Number(a.limit) || 50)));
      return { total, shown: rows.length, projects: rows };
    },
  },
  {
    name: "get_project",
    description: "Everything about one paper: details, authors, journal history with events, tasks, funding statements and funding pool.",
    readOnly: true,
    inputSchema: obj({ project: PROJECT_REF }, ["project"]),
    async run(a, user) {
      const c = await context(user);
      return projectFull(findProject(c.projects, a.project), c);
    },
  },
  {
    name: "create_project",
    description: "Add a new paper. The serial no. is only set if you give one; it is never assigned automatically.",
    inputSchema: obj(
      {
        title: str,
        serial: { type: "string", description: "Optional. Leave out if the paper has no number yet." },
        abstract: str,
        keywords: str,
        notes: str,
        target_journal: { type: "string", description: "Optional journal (id, short name or name) planned for submission." },
      },
      ["title"]
    ),
    async run(a, user) {
      const c = await context(user);
      const targetJournalId = a.target_journal ? findJournal(c.journals, a.target_journal).id : "";
      const p = await createProject({ ...a, targetJournalId }, user);
      return projectRow(p, { ...c, projects: [...c.projects, p] });
    },
  },
  {
    name: "update_project",
    description:
      'Change a paper\'s details. Send only the fields to change. serial "" removes the number. target_journal "" clears it. archived true moves it to the archive (left out of all counts); false restores it.',
    inputSchema: obj(
      { project: PROJECT_REF, serial: str, title: str, abstract: str, keywords: str, notes: str, target_journal: str, archived: { type: "boolean" } },
      ["project"]
    ),
    async run(a, user) {
      const c = await context(user);
      const p = findProject(c.projects, a.project);
      const patch: Args = {};
      for (const k of ["serial", "title", "abstract", "keywords", "notes", "archived"]) if (k in a) patch[k] = a[k];
      if ("target_journal" in a) patch.targetJournalId = String(a.target_journal ?? "").trim() ? findJournal(c.journals, a.target_journal).id : "";
      if (!Object.keys(patch).length) throw new ToolError("Nothing to change.");
      return projectRow(await updateProject(p.id, patch, user), c);
    },
  },
  {
    name: "add_submission",
    description:
      "Record that a paper was submitted to a journal (adds a journal-history entry with a Submitted event). The journal must already be in the directory (create_journal first if not). tracking_url defaults to the journal's submission link.",
    inputSchema: obj(
      { project: PROJECT_REF, journal: str, date: DATE, manuscript_id: str, tracking_url: { type: "string", description: "Where the authors check this submission's status." }, note: str },
      ["project", "journal"]
    ),
    async run(a, user) {
      const c = await context(user);
      const p = findProject(c.projects, a.project);
      const j = findJournal(c.journals, a.journal);
      const sub: Submission = {
        id: newId(),
        journalId: j.id,
        manuscriptId: String(a.manuscript_id ?? ""),
        doi: "",
        articleUrl: "",
        trackingUrl: String(a.tracking_url ?? "").trim() || j.submissionUrl,
        notes: "",
        events: [{ id: newId(), type: "submitted", date: a.date || today(), note: String(a.note ?? "") }],
        createdAt: new Date().toISOString(),
      };
      const patch: Args = { submissions: [...p.submissions, sub] };
      if (p.targetJournalId === j.id) patch.targetJournalId = "";
      const next = await updateProject(p.id, patch, user);
      return projectFull(next, c).submissions.find((s) => s.submissionId === sub.id);
    },
  },
  {
    name: "add_submission_event",
    description: `Add a step to a paper's journal history, e.g. under review, revision requested, accepted, published, rejected. Types: ${EVENTS.join(", ")}. If submission is left out, the active (or newest) submission is used.`,
    inputSchema: obj(
      {
        project: PROJECT_REF,
        type: { type: "string", enum: EVENTS },
        date: DATE,
        note: str,
        submission: { type: "string", description: "Optional: submission id, manuscript id or journal name." },
      },
      ["project", "type"]
    ),
    async run(a, user) {
      const c = await context(user);
      const p = findProject(c.projects, a.project);
      const sub = findSubmission(p, c.journals, a.submission);
      if (!EVENTS.includes(a.type)) throw new ToolError(`Unknown event type "${a.type}".`);
      const event = { id: newId(), type: a.type as EventType, date: a.date || today(), note: String(a.note ?? "") };
      const submissions = p.submissions.map((s) => (s.id === sub.id ? { ...s, events: [...s.events, event] } : s));
      const next = await updateProject(p.id, { submissions }, user);
      return { stage: STAGE_LABELS[projectStage(next).stage], submission: projectFull(next, c).submissions.find((s) => s.submissionId === sub.id) };
    },
  },
  {
    name: "update_submission",
    description:
      "Change a journal-history entry: manuscript id, tracking link (where its status is checked), DOI, article link or notes. Send only what changes. If submission is left out, the active (or newest) one is used.",
    inputSchema: obj({ project: PROJECT_REF, submission: str, manuscript_id: str, tracking_url: str, doi: str, article_url: str, notes: str }, ["project"]),
    async run(a, user) {
      const c = await context(user);
      const p = findProject(c.projects, a.project);
      const sub = findSubmission(p, c.journals, a.submission);
      const change: Args = {};
      if ("manuscript_id" in a) change.manuscriptId = a.manuscript_id;
      if ("doi" in a) change.doi = String(a.doi ?? "").replace(/^https?:\/\/(dx\.)?doi\.org\//i, "");
      if ("article_url" in a) change.articleUrl = a.article_url;
      if ("tracking_url" in a) change.trackingUrl = String(a.tracking_url ?? "").trim();
      if ("notes" in a) change.notes = a.notes;
      const submissions = p.submissions.map((s) => (s.id === sub.id ? { ...s, ...change } : s));
      const next = await updateProject(p.id, { submissions }, user);
      return projectFull(next, c).submissions.find((s) => s.submissionId === sub.id);
    },
  },
  {
    name: "add_task",
    description: "Add a pending task to a paper.",
    inputSchema: obj({ project: PROJECT_REF, text: str, from: { type: "string", description: "Who it is pending from." }, due: DATE }, ["project", "text"]),
    async run(a, user) {
      const c = await context(user);
      const p = findProject(c.projects, a.project);
      const task = { id: newId(), text: a.text, from: a.from ?? "", status: "open", due: a.due ?? "", createdAt: new Date().toISOString(), doneAt: "" };
      const next = await updateProject(p.id, { tasks: [...p.tasks, task] }, user);
      return next.tasks.find((t) => t.id === task.id);
    },
  },
  {
    name: "set_task_status",
    description: "Mark a paper's task as done (or open again).",
    inputSchema: obj({ project: PROJECT_REF, task: { type: "string", description: "Task id or part of its text." }, done: { type: "boolean", description: "Default true." } }, ["project", "task"]),
    async run(a, user) {
      const c = await context(user);
      const p = findProject(c.projects, a.project);
      const t = pickOne("task", String(a.task), p.tasks, (x) => `${x.id} ${x.text}`, [(x) => x.id === a.task, (x) => low(x.text).includes(low(a.task))]);
      const done = a.done !== false;
      const tasks = p.tasks.map((x) => (x.id === t.id ? { ...x, status: done ? "done" : "open", doneAt: done ? new Date().toISOString() : "" } : x));
      const next = await updateProject(p.id, { tasks }, user);
      return next.tasks.find((x) => x.id === t.id);
    },
  },
  {
    name: "add_project_author",
    description: "Add an author from the directory to a paper's author list (create_author first if they are not in the directory). Their first affiliation is used unless affiliation_ids is given.",
    inputSchema: obj(
      {
        project: PROJECT_REF,
        author: { type: "string", description: "Author id, email or name." },
        position: { type: "number", description: "1 = first author. Default: last." },
        corresponding: { type: "boolean" },
        equal_contribution: { type: "boolean" },
        affiliation_ids: { type: "array", items: str },
        credit_roles: { type: "array", items: { type: "string", enum: [...CREDIT_ROLES] } },
        note: str,
      },
      ["project", "author"]
    ),
    async run(a, user) {
      const c = await context(user);
      const p = findProject(c.projects, a.project);
      const au = findAuthor(c.authors, a.author);
      if (p.authors.some((x) => x.authorId === au.id)) throw new ToolError(`${authorName(au)} is already on this paper.`);
      const entry = {
        authorId: au.id,
        affiliationIds: Array.isArray(a.affiliation_ids) ? a.affiliation_ids : au.affiliations[0] ? [au.affiliations[0].id] : [],
        corresponding: a.corresponding === true,
        equalContribution: a.equal_contribution === true,
        creditRoles: Array.isArray(a.credit_roles) ? a.credit_roles : [],
        note: String(a.note ?? ""),
      };
      const list = [...p.authors];
      const pos = Number(a.position);
      if (pos >= 1 && pos <= list.length) list.splice(pos - 1, 0, entry);
      else list.push(entry);
      const next = await updateProject(p.id, { authors: list }, user);
      return projectFull(next, c).authors;
    },
  },
  {
    name: "remove_project_author",
    description: "Take an author off a paper's author list (they stay in the directory).",
    inputSchema: obj({ project: PROJECT_REF, author: str }, ["project", "author"]),
    async run(a, user) {
      const c = await context(user);
      const p = findProject(c.projects, a.project);
      const onPaper = c.authors.filter((x) => p.authors.some((pa) => pa.authorId === x.id));
      const au = findAuthor(onPaper, a.author);
      const next = await updateProject(p.id, { authors: p.authors.filter((x) => x.authorId !== au.id) }, user);
      return projectFull(next, c).authors;
    },
  },
  {
    name: "add_pool_entry",
    description:
      'Add money to a paper\'s internal funding pool. kind "contribution" = an author put money in (author required). Payments out: "apc" (journal charge), "author" (paid to an author, author required) or "other".',
    inputSchema: obj(
      {
        project: PROJECT_REF,
        kind: { type: "string", enum: ["contribution", "apc", "author", "other"] },
        amount: { type: "number" },
        author: str,
        date: DATE,
        note: str,
        currency: { type: "string", description: "Only to change the pool's currency (default PKR)." },
      },
      ["project", "kind", "amount"]
    ),
    async run(a, user) {
      const c = await context(user);
      const p = findProject(c.projects, a.project);
      const pool = structuredClone(p.pool);
      if (a.currency) pool.currency = String(a.currency);
      const date = a.date || today();
      const note = String(a.note ?? "");
      const authorId = a.author ? findAuthor(c.authors, a.author).id : "";
      if ((a.kind === "contribution" || a.kind === "author") && !authorId) throw new ToolError("Say which author.");
      if (a.kind === "contribution") pool.contributions.push({ id: newId(), authorId, amount: Number(a.amount), date, note });
      else {
        const sub = a.kind === "apc" ? sortedSubmissions(p)[0] : undefined;
        pool.payments.push({ id: newId(), kind: a.kind, authorId: a.kind === "author" ? authorId : "", submissionId: sub?.id ?? "", amount: Number(a.amount), date, note });
      }
      const next = await updateProject(p.id, { pool }, user);
      return projectFull(next, c).fundingPool;
    },
  },
  {
    name: "replace_project_section",
    description:
      "For anything the other tools don't cover (e.g. editing or removing a journal event, funding statements, reordering authors). Replaces one whole section of a paper with the value given. Always read the paper with get_project first and send the full section back with your change; anything left out is removed. Sections: authors, submissions, tasks, fundingStatements, pool. Use the raw ids (authorId, journalId, eventId as id).",
    inputSchema: obj(
      {
        project: PROJECT_REF,
        section: { type: "string", enum: ["authors", "submissions", "tasks", "fundingStatements", "pool"] },
        value: { description: "The complete new section (array, or an object for pool)." },
      },
      ["project", "section", "value"]
    ),
    async run(a, user) {
      const c = await context(user);
      const p = findProject(c.projects, a.project);
      let value = a.value;
      if (typeof value === "string") {
        try {
          value = JSON.parse(value);
        } catch {
          throw new ToolError("value must be JSON.");
        }
      }
      if (a.section === "pool" ? typeof value !== "object" || Array.isArray(value) : !Array.isArray(value))
        throw new ToolError(a.section === "pool" ? "pool must be an object." : `${a.section} must be an array.`);
      if (a.section === "submissions")
        value = (value as Args[]).map((s) => ({ ...s, events: (s.events ?? []).map((e: Args) => ({ ...e, id: e.id ?? e.eventId })), id: s.id ?? s.submissionId }));
      const next = await updateProject(p.id, { [a.section]: value }, user);
      return projectFull(next, c);
    },
  },
  {
    name: "find_authors",
    description: "Search the author directory by name, email or institution. Returns ids and affiliation ids.",
    readOnly: true,
    inputSchema: obj({ query: str }),
    async run(a, user) {
      const c = await context(user);
      const t = low(a.query);
      const hits = c.authors.filter(
        (x) => !t || low([x.fullName, x.email, x.altEmail, x.orcid, ...x.affiliations.map((f) => f.institution)].join(" ")).includes(t)
      );
      return { total: hits.length, authors: hits.slice(0, 100).map(authorBrief) };
    },
  },
  {
    name: "create_author",
    description: "Add a person to the author directory.",
    inputSchema: obj(AUTHOR_FIELDS),
    async run(a, user) {
      const draft = normAuthor({ ...a, createdBy: user.id });
      if (!draft.fullName && !draft.email) throw new ToolError("Give the author at least a name or an email.");
      const result = await mutate("authors", (items) => {
        const same = draft.email ? items.find((x) => x.email === draft.email || x.altEmail === draft.email) : undefined;
        if (same) return { existing: same, created: null };
        items.push(draft);
        return { existing: null, created: draft };
      });
      if (result.existing) throw new ToolError(`An author with this email is already in the directory (id ${result.existing.id}). Use update_author.`);
      return authorBrief(result.created!);
    },
  },
  {
    name: "update_author",
    description: "Change an author's details. Send only the fields to change (affiliations replaces the whole list).",
    inputSchema: obj({ author: { type: "string", description: "Author id, email or name." }, ...AUTHOR_FIELDS }, ["author"]),
    async run(a, user) {
      const c = await context(user);
      const au = findAuthor(c.authors, a.author);
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { author, ...fields } = a;
      const next = await mutate("authors", (items) => {
        const i = items.findIndex((x) => x.id === au.id);
        if (i < 0) throw new ToolError("Author not found.");
        items[i] = normAuthor({ ...items[i], ...fields }, items[i]);
        return items[i];
      });
      return authorBrief(next);
    },
  },
  {
    name: "find_journals",
    description: "Search the journal directory by name, short name or publisher. Each result's `details` is the same summary the copy buttons give (name, ISSN, Scopus, WoS, APC, APC coverage).",
    readOnly: true,
    inputSchema: obj({ query: str }),
    async run(a, user) {
      const c = await context(user);
      const t = low(a.query);
      const hits = c.journals.filter((j) => !t || low([j.name, j.alias, j.publisher].join(" ")).includes(t));
      return {
        total: hits.length,
        journals: hits.slice(0, 100).map((j) => ({
          id: j.id,
          name: j.name,
          alias: j.alias,
          publisher: j.publisher,
          scopusQuartile: j.scopusQuartile,
          jcrQuartile: j.jcrQuartile,
          wosIndex: j.wosIndex,
          impactFactor: j.impactFactor,
          apc: j.apcAmount ? `${j.apcAmount} ${j.apcCurrency}` : "",
          apcCoverage: j.apcCoverage,
          details: journalDetailsText(j),
          url: j.url,
          submissionUrl: j.submissionUrl,
          notes: j.notes,
        })),
      };
    },
  },
  {
    name: "create_journal",
    description: 'Add a journal to the directory. impactFactor: fill it only if the journal is in SCIE; otherwise write "Emerging".',
    inputSchema: obj(JOURNAL_FIELDS, ["name"]),
    async run(a, user) {
      const draft = normJournal({ ...a, createdBy: user.id });
      if (!draft.name) throw new ToolError("Journal name is required.");
      const result = await mutate("journals", (items) => {
        const same = items.find((j) => j.name.toLowerCase() === draft.name.toLowerCase());
        if (same) return { existing: same, created: null };
        items.push(draft);
        return { existing: null, created: draft };
      });
      if (result.existing) throw new ToolError(`This journal is already in the directory (id ${result.existing.id}).`);
      return result.created!;
    },
  },
  {
    name: "update_journal",
    description: "Change a journal's details. Send only the fields to change.",
    inputSchema: obj({ journal: { type: "string", description: "Journal id, short name or name." }, ...JOURNAL_FIELDS }, ["journal"]),
    async run(a, user) {
      const c = await context(user);
      const j = findJournal(c.journals, a.journal);
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { journal, ...fields } = a;
      return mutate("journals", (items) => {
        const i = items.findIndex((x) => x.id === j.id);
        if (i < 0) throw new ToolError("Journal not found.");
        items[i] = normJournal({ ...items[i], ...fields }, items[i]);
        return items[i];
      });
    },
  },
];

/* ---------------- JSON-RPC (MCP over streamable HTTP, stateless) ---------------- */

const PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];

const INSTRUCTIONS =
  "Manuscript Desk: the user's research-paper manager. Find a paper with find_projects before changing it, and refer to papers by id when several match. " +
  "Serial numbers are typed by hand and are never assigned automatically. Papers cannot be deleted from here; archive them instead.";

type RpcRequest = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Args };

function toolList() {
  return TOOLS.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema,
    annotations: { readOnlyHint: !!t.readOnly, destructiveHint: false },
  }));
}

async function callTool(params: Args) {
  const tool = TOOLS.find((t) => t.name === params?.name);
  if (!tool) return { content: [{ type: "text", text: `Unknown tool: ${params?.name}` }], isError: true };
  try {
    const user = await actingUser();
    const result = await tool.run(params.arguments ?? {}, user);
    return { content: [{ type: "text", text: JSON.stringify(result, null, 1) }] };
  } catch (e) {
    const known = e instanceof ToolError || e instanceof ProjectError;
    if (!known) console.error(e);
    return { content: [{ type: "text", text: known ? (e as Error).message : `Error: ${(e as Error).message}` }], isError: true };
  }
}

/** Handle one JSON-RPC message. Returns null for notifications (no reply). */
export async function handleRpc(msg: RpcRequest): Promise<Args | null> {
  const isNotification = msg.id === undefined || msg.id === null;
  const reply = (result: unknown) => ({ jsonrpc: "2.0", id: msg.id, result });
  const error = (code: number, message: string) => ({ jsonrpc: "2.0", id: msg.id ?? null, error: { code, message } });

  if (!msg || typeof msg.method !== "string") return error(-32600, "Invalid request");
  if (isNotification) return null;

  switch (msg.method) {
    case "initialize": {
      const asked = String(msg.params?.protocolVersion ?? "");
      return reply({
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "manuscript-desk", title: "Manuscript Desk", version: "1.0.0" },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: toolList() });
    case "tools/call":
      return reply(await callTool(msg.params ?? {}));
    case "resources/list":
      return reply({ resources: [] });
    case "prompts/list":
      return reply({ prompts: [] });
    default:
      return error(-32601, `Method not found: ${msg.method}`);
  }
}
