// The Workspace's MIND tabs (web/mindwork.js): Maps, Docs and Code read and write the signed-in user's own MIND apps (mind maps, MIND
// documents, MIND Repos), and the canvas saves and publishes into them. Every call uses THIS user's runtime key (Runtime.mindRest), exactly
// like the Studio Projects board (work.ts): an account only ever sees and changes its own MIND.
//
// Routes (all under /ws/mind/):
//   GET  status                         is MIND connected here
//   GET  apps?today=YYYY-MM-DD          the other MIND apps, each with a live one-liner where MIND answers quickly
//   GET  maps | maps/:id                PUT maps/:id {name?, data}            POST maps {name}
//   GET  docs?q=&page= | docs/:id       PATCH docs/:id {content, title?}      POST docs {title, content}
//   POST docs/:id/publish               the ONLY place a link is made: the user's own click on Publish
//   GET  repos | repos/:id/tree | repos/:id/file?path= | repos/:id/diff[?path=]
//   POST canvas/save {title, kind, content | files[], entry?, as?}   a page -> MIND document; an app -> MIND repo (as:"page": one inlined page)
//   POST repos {name} | repos/:id/link {owner,name,branch?} | repos/:id/pull | repos/:id/push {message}    PUT repos/:id/file {path, content}
//   POST repos/:id/create-github {name?, private?, description?}   a new EMPTY GitHub repo (private unless asked), linked; files go up on push
//   GET  repos/:id/log?limit= | repos/:id/branches                the linked branch's history and the repo's branches
//   GET  github/repos?q=&limit=                                   the repos of the GitHub connected in MIND ({connected:false} when it is not)
//   POST github/import {repo:"owner/name", branch?}               a new MIND repo linked to that GitHub repo, pulled
//   Sheets: GET sheets | sheets/:id?offset=   POST sheets {name, columns?} | sheets/:id/columns {name,type,options?} | sheets/:id/rows {cells}
//           PATCH sheets/:id/rows/:row {cells}   DELETE sheets/:id/rows/:row
//   Forms:  GET forms | forms/:id | forms/:id/submissions   POST forms {name, description?, fields}  (made UNPUBLISHED)
//           PATCH forms/:id {name?, description?, fields?, published?}   published:true only from the user's own Publish click
//   LIFE:   GET life?q=&status=&done=1 | life/:id   POST life {title, ...}   PATCH life/:id {title?, status?, priority?, dueDate?, description?}
//           POST life/:id/complete
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Runtime } from "../types.ts";
import { appsOverview, formFields, mapData, mindApps, mindWork, safeRepoPath, MAX_DOC_CHARS, MAX_ROWS_PAGE, SHEET_COLUMN_TYPES, type FormField, type MapData } from "../mind/workspace.ts";
import { canvasFiles } from "../tools/canvas.ts";
import { inlineApp } from "./canvas.ts";

export type Rest = NonNullable<Runtime["mindRest"]>;
type Json = Record<string, unknown>;

export interface MindWorkDeps {
  rest?: Rest;
  readJson(req: IncomingMessage): Promise<Json>;
  sendJson(res: ServerResponse, status: number, body: unknown): void;
}

const ID_RE = /^[A-Za-z0-9_.:-]{1,100}$/;
const str = (v: unknown, n: number): string => (typeof v === "string" ? v.trim().slice(0, n) : "");

/** MIND's error as the Workspace shows it: status kept (401 sign in again, 404 not offered here, 409 GitHub), message short, no key. */
function fromMind(e: unknown): { status: number; body: { error: string; code?: string } } {
  const st = Number((e as { status?: number })?.status) || 502;
  const msg = String((e as Error)?.message ?? e).split("\n")[0].replace(/^MIND [^:]*: (HTTP \d+ ?)?/, "").slice(0, 240) || "MIND did not answer";
  if (st === 401 || st === 403) return { status: 401, body: { error: "MIND did not accept your key. Sign in with MIND again.", code: "mind_auth" } };
  if (st === 404 && /^Not Found$/.test(msg)) return { status: 404, body: { error: "This MIND does not offer that yet.", code: "mind_missing" } };
  return { status: st >= 400 && st < 600 ? st : 502, body: { error: msg } };
}

export function createMindWorkApi(d: MindWorkDeps) {
  const { sendJson } = d;
  return {
    async handle(req: IncomingMessage, res: ServerResponse, path: string, query: URLSearchParams, method: string): Promise<boolean> {
      if (!path.startsWith("/ws/mind/")) return false;
      const sub = path.slice("/ws/mind/".length).split("/").map((s) => { try { return decodeURIComponent(s); } catch { return "\u0000"; } });
      if (sub[0] === "status") { sendJson(res, 200, { connected: !!d.rest }); return true; }
      if (!d.rest) { sendJson(res, 409, { error: "Sign in with MIND to use your maps, documents and repos here.", code: "mind_signin" }); return true; }
      const w = mindWork(d.rest);
      const ac = new AbortController();
      res.on("close", () => { if (!res.writableEnded) ac.abort(); });
      const sig = ac.signal;
      const body = async (): Promise<Json> => (method === "GET" ? {} : await d.readJson(req).catch(() => ({})));
      const bad = (msg: string) => { sendJson(res, 400, { error: msg }); return true; };
      const idOk = (v: string | undefined): v is string => !!v && ID_RE.test(v);
      try {
        // ---- the other MIND apps (Sheets, Forms, Calendar, LIFE, CRM ...): a light list with live one-liners and links into MIND
        if (sub[0] === "apps" && sub.length === 1 && method === "GET") {
          const today = /^\d{4}-\d{2}-\d{2}$/.test(query.get("today") ?? "") ? query.get("today")! : new Date().toISOString().slice(0, 10);
          sendJson(res, 200, { apps: await appsOverview(d.rest, today, sig) }); return true;
        }
        // ---- maps
        if (sub[0] === "maps") {
          if (sub.length === 1 && method === "GET") { sendJson(res, 200, { maps: await w.listMaps(sig) }); return true; }
          if (sub.length === 1 && method === "POST") {
            const b = await body();
            const m = await w.createMap(str(b.name, 120) || "Untitled map", { nodes: [{ id: "n1", x: 0, y: 0, title: str(b.name, 120) || "Main idea", shape: "rounded", color: "purple" }], edges: [], notes: [], camera: null, defaults: { shape: "rounded", color: "slate" }, nextId: 3 }, sig);
            sendJson(res, 200, { map: m }); return true;
          }
          if (sub.length === 2 && idOk(sub[1])) {
            if (method === "GET") { sendJson(res, 200, { map: await w.getMap(sub[1], sig) }); return true; }
            if (method === "PUT") {
              const b = await body();
              const patch: { name?: string; data?: MapData } = {};
              if (typeof b.name === "string") patch.name = b.name;
              if (b.data && typeof b.data === "object") {
                const raw = b.data as Json;
                const dd = mapData({ nodes: raw.nodes, edges: raw.edges }, { camera: raw.camera, defaults: raw.defaults, notes: Array.isArray(raw.notes) ? raw.notes : [], nextId: Number(raw.nextId) || undefined });
                if (typeof dd === "string") return bad(dd);
                patch.data = dd;
              }
              sendJson(res, 200, { map: await w.updateMap(sub[1], patch, sig) }); return true;
            }
          }
          return bad("unknown maps request");
        }
        // ---- docs
        if (sub[0] === "docs") {
          if (sub.length === 1 && method === "GET") { const page = Math.max(1, Math.floor(Number(query.get("page")) || 1)); sendJson(res, 200, await w.listDocs({ q: query.get("q") ?? undefined, page, pageSize: 25 }, sig)); return true; }
          if (sub.length === 1 && method === "POST") {
            const b = await body();
            const content = typeof b.content === "string" ? b.content : "";
            if (!str(b.title, 200) || !content.trim()) return bad("a document needs a title and some text");
            if (content.length > MAX_DOC_CHARS) return bad("that document is too long");
            sendJson(res, 200, { doc: await w.createDoc({ title: str(b.title, 200), content }, sig) }); return true;
          }
          if (idOk(sub[1]) && sub.length === 2) {
            if (method === "GET") { sendJson(res, 200, { doc: await w.getDoc(sub[1], sig) }); return true; }
            if (method === "PATCH") {
              const b = await body();
              const content = typeof b.content === "string" ? b.content : "";
              if (content.trim().length < 10) return bad("MIND needs at least 10 characters of text");
              if (content.length > MAX_DOC_CHARS) return bad("that document is too long");
              sendJson(res, 200, { doc: await w.updateDoc(sub[1], { content, title: str(b.title, 200) || undefined }, sig) }); return true;
            }
          }
          if (idOk(sub[1]) && sub[2] === "publish" && method === "POST") { sendJson(res, 200, await w.shareDoc(sub[1], sig)); return true; }
          return bad("unknown docs request");
        }
        // ---- the GitHub the user connected in MIND: its repos (to import or link), and one-step import into a new MIND repo
        if (sub[0] === "github" && sub[1] === "repos" && sub.length === 2 && method === "GET") {
          sendJson(res, 200, await w.githubRepos(str(query.get("q"), 100), Math.floor(Number(query.get("limit")) || 100), sig)); return true;
        }
        if (sub[0] === "github" && sub[1] === "import" && sub.length === 2 && method === "POST") {
          const b = await body();
          const full = str(b.repo, 201);
          const m = /^([A-Za-z0-9-]{1,100})\/([A-Za-z0-9._-]{1,100})$/.exec(full);
          if (!m) return bad("pick a GitHub repo (owner/name)");
          const branch = str(b.branch, 200);
          if (branch && !/^[A-Za-z0-9._\/-]{1,200}$/.test(branch)) return bad("that branch name is not valid");
          sendJson(res, 200, await w.importGithub({ owner: m[1], name: m[2], branch: branch || undefined }, sig)); return true;
        }
        // ---- repos
        if (sub[0] === "repos") {
          if (sub.length === 1 && method === "GET") { sendJson(res, 200, { repos: await w.listRepos(sig) }); return true; }
          if (sub.length === 1 && method === "POST") { const b = await body(); if (!str(b.name, 120)) return bad("a repo needs a name"); sendJson(res, 200, { repo: await w.createRepo(str(b.name, 120), sig) }); return true; }
          const id = sub[1];
          if (!idOk(id)) return bad("unknown repo");
          const op = sub[2];
          if (op === "tree" && method === "GET") { sendJson(res, 200, await w.tree(id, sig)); return true; }
          if (op === "file" && method === "GET") { const p = safeRepoPath(query.get("path")); if (!p) return bad("bad path"); sendJson(res, 200, await w.readFile(id, p, sig)); return true; }
          if (op === "file" && method === "PUT") {
            const b = await body();
            const p = safeRepoPath(b.path);
            if (!p) return bad("bad path");
            const content = typeof b.content === "string" ? b.content : "";
            if (content.length > 1_000_000) return bad("that file is too large");
            sendJson(res, 200, await w.writeFile(id, p, content, sig)); return true;
          }
          if (op === "diff" && method === "GET") { const raw = query.get("path"); const p = raw ? safeRepoPath(raw) : undefined; if (raw && !p) return bad("bad path"); sendJson(res, 200, await w.diff(id, p, sig)); return true; }
          if (op === "link" && method === "POST") { const b = await body(); if (!str(b.owner, 100) || !str(b.name, 100)) return bad("owner and name of the GitHub repo are needed"); await w.link(id, { owner: str(b.owner, 100), name: str(b.name, 100), branch: str(b.branch, 200) || undefined }, sig); sendJson(res, 200, { ok: true }); return true; }
          if (op === "pull" && method === "POST") { sendJson(res, 200, await w.pull(id, sig)); return true; }
          if (op === "push" && method === "POST") { const b = await body(); if (!str(b.message, 300)) return bad("a commit message is needed"); sendJson(res, 200, await w.push(id, str(b.message, 300), undefined, sig)); return true; }
          if (op === "create-github" && method === "POST") {
            const b = await body();
            const name = str(b.name, 100);
            if (name && !/^[A-Za-z0-9._-]{1,100}$/.test(name)) return bad("a GitHub repo name uses letters, numbers, dots, dashes and underscores");
            sendJson(res, 200, { repo: await w.createGithub(id, { name: name || undefined, private: b.private !== false, description: str(b.description, 350) || undefined }, sig) }); return true;
          }
          if (op === "log" && method === "GET") { sendJson(res, 200, await w.log(id, Math.floor(Number(query.get("limit")) || 30), sig)); return true; }
          if (op === "branches" && method === "GET") { sendJson(res, 200, await w.branches(id, sig)); return true; }
          return bad("unknown repo request");
        }
        // ---- Sheets, Forms and LIFE, edited in place from the Apps tab (the user's own MIND; nothing here is shared)
        const A = mindApps(d.rest);
        const cellsOf = (v: unknown): Json | undefined => (v && typeof v === "object" && !Array.isArray(v) && Object.keys(v as Json).length <= 100 ? (v as Json) : undefined);
        if (sub[0] === "sheets") {
          if (sub.length === 1 && method === "GET") { sendJson(res, 200, { tables: await A.listTables(sig) }); return true; }
          if (sub.length === 1 && method === "POST") {
            const b = await body();
            if (!str(b.name, 120)) return bad("a table needs a name");
            const cols = Array.isArray(b.columns) ? (b.columns as Json[]).filter((c) => c && str(c.name, 120)).map((c) => ({ name: str(c.name, 120), type: SHEET_COLUMN_TYPES.includes(c.type as never) ? String(c.type) : "text" })) : undefined;
            sendJson(res, 200, { table: await A.createTable(str(b.name, 120), cols, sig) }); return true;
          }
          const id = sub[1];
          if (!idOk(id)) return bad("unknown table");
          if (sub.length === 2 && method === "GET") {
            const offset = Math.max(0, Math.floor(Number(query.get("offset")) || 0));
            const [table, rows] = await Promise.all([A.getTable(id, sig), A.rows(id, { limit: MAX_ROWS_PAGE, offset }, sig)]);
            sendJson(res, 200, { table, rows: rows.rows, total: rows.total, offset }); return true;
          }
          if (sub[2] === "columns" && sub.length === 3 && method === "POST") {
            const b = await body();
            if (!str(b.name, 120)) return bad("a column needs a name");
            const options = Array.isArray(b.options) ? (b.options as unknown[]).map((o) => str(o, 120)).filter(Boolean) : undefined;
            if (b.type === "select" && !options?.length) return bad("a select column needs options");
            sendJson(res, 200, { table: await A.addColumn(id, { name: str(b.name, 120), type: String(b.type ?? "text"), options }, sig) }); return true;
          }
          if (sub[2] === "rows" && sub.length === 3 && method === "POST") { const b = await body(); sendJson(res, 200, { row: await A.addRow(id, cellsOf(b.cells) ?? {}, sig) }); return true; }
          if (sub[2] === "rows" && sub.length === 4 && idOk(sub[3])) {
            if (method === "PATCH") { const b = await body(); const cells = cellsOf(b.cells); if (!cells) return bad("cells must be an object of column id to value"); sendJson(res, 200, { row: await A.updateRow(id, sub[3], cells, sig) }); return true; }
            if (method === "DELETE") { await A.deleteRow(id, sub[3], sig); sendJson(res, 200, { ok: true }); return true; }
          }
          return bad("unknown sheets request");
        }
        if (sub[0] === "forms") {
          if (sub.length === 1 && method === "GET") { sendJson(res, 200, { forms: await A.listForms(sig) }); return true; }
          if (sub.length === 1 && method === "POST") {
            const b = await body();
            if (!str(b.name, 200)) return bad("a form needs a name");
            const fields = formFields(b.fields ?? []);
            if (typeof fields === "string") return bad(fields);
            sendJson(res, 200, { form: await A.createForm({ name: str(b.name, 200), description: str(b.description, 2000) || undefined, fields }, sig) }); return true;
          }
          const id = sub[1];
          if (!idOk(id)) return bad("unknown form");
          if (sub.length === 2 && method === "GET") { sendJson(res, 200, { form: await A.getForm(id, sig) }); return true; }
          if (sub.length === 2 && method === "PATCH") {
            const b = await body();
            const patch: { name?: string; description?: string; fields?: FormField[]; published?: boolean } = {};
            if (typeof b.name === "string") { if (!str(b.name, 200)) return bad("a form needs a name"); patch.name = str(b.name, 200); }
            if (typeof b.description === "string") patch.description = str(b.description, 2000);
            if (b.fields !== undefined) { const f = formFields(b.fields); if (typeof f === "string") return bad(f); patch.fields = f; }
            if (typeof b.published === "boolean") patch.published = b.published;
            sendJson(res, 200, { form: await A.updateForm(id, patch, sig) }); return true;
          }
          if (sub[2] === "submissions" && sub.length === 3 && method === "GET") { sendJson(res, 200, { submissions: (await A.submissions(id, sig)).slice(0, 200) }); return true; }
          return bad("unknown forms request");
        }
        if (sub[0] === "life") {
          if (sub.length === 1 && method === "GET") {
            sendJson(res, 200, await A.listLife({ q: query.get("q") ?? undefined, status: query.get("status") ?? undefined, type: query.get("type") ?? undefined, parentId: idOk(query.get("parent") ?? undefined) ? query.get("parent")! : undefined, includeDone: query.get("done") === "1", limit: 100 }, sig)); return true;
          }
          if (sub.length === 1 && method === "POST") {
            const b = await body();
            if (!str(b.title, 300)) return bad("an item needs a title");
            sendJson(res, 200, { item: await A.createLife({ title: str(b.title, 300), description: str(b.description, 5000) || undefined, status: str(b.status, 40) || undefined, priority: str(b.priority, 20) || undefined, dueDate: str(b.dueDate, 30) || undefined, type: str(b.type, 20) || undefined, parentId: idOk(str(b.parentId, 100)) ? str(b.parentId, 100) : undefined }, sig) }); return true;
          }
          const id = sub[1];
          if (!idOk(id)) return bad("unknown item");
          if (sub.length === 2 && method === "GET") { sendJson(res, 200, { item: await A.getLife(id, sig) }); return true; }
          if (sub.length === 2 && method === "PATCH") {
            const b = await body();
            const p: { title?: string; description?: string; status?: string; priority?: string; dueDate?: string | null } = {};
            if (typeof b.title === "string") { if (!str(b.title, 300)) return bad("an item needs a title"); p.title = str(b.title, 300); }
            if (typeof b.description === "string") p.description = str(b.description, 5000);
            if (typeof b.status === "string") p.status = b.status;
            if (typeof b.priority === "string") p.priority = b.priority;
            if (b.dueDate === null || typeof b.dueDate === "string") p.dueDate = b.dueDate ? str(b.dueDate, 30) : null;
            sendJson(res, 200, { item: await A.updateLife(id, p, sig) }); return true;
          }
          if (sub[2] === "complete" && sub.length === 3 && method === "POST") { await A.completeLife(id, sig); sendJson(res, 200, { ok: true }); return true; }
          return bad("unknown LIFE request");
        }
        // ---- canvas: save what Daebot built into the user's OWN MIND (nothing is shared here; Publish then calls docs/:id/publish)
        // A page becomes a MIND document; a multi-file app becomes a MIND repo folder, or with as:"page" one self-contained page (for Publish).
        if (sub[0] === "canvas" && sub[1] === "save" && method === "POST") {
          const b = await body();
          const title = str(b.title, 120) || "Canvas";
          const files = canvasFiles(b.files);
          if (typeof files === "string") return bad(files);
          let note = "";
          if (files.length && b.as !== "page") {
            try {
              const repo = await w.createRepo(title, sig);
              for (const f of files) await w.writeFile(repo.id, f.path, f.content, sig);
              sendJson(res, 200, { saved: "repo", repo: { id: repo.id, name: repo.name, url: repo.url }, files: files.length }); return true;
            } catch (e) {
              // A MIND without MIND Repos yet: keep the app as one self-contained page instead of failing the save.
              if ((e as { code?: string })?.code !== "repos_unavailable") throw e;
              note = "This MIND cannot hold repos yet, so the app was saved as one page.";
            }
          }
          let kind = b.kind === "markdown" || b.kind === "svg" ? String(b.kind) : "html";
          let content = typeof b.content === "string" ? b.content : "";
          if (files.length) {
            const entry = (typeof b.entry === "string" && files.find((f) => f.path === b.entry)?.path) || files.find((f) => f.path === "index.html")?.path || files.find((f) => /\.html?$/i.test(f.path))?.path;
            if (!entry) return bad("the app has no html page");
            content = inlineApp(files, entry); kind = "html";
          }
          if (!content.trim()) return bad("the canvas is empty");
          if (content.length > MAX_DOC_CHARS) return bad("that canvas is too large to save as one document");
          // The title carries the kind (".html", ".svg") so MIND's viewer shows the page as a page, not as text.
          const docTitle = kind === "markdown" ? title : `${title}${title.toLowerCase().endsWith(`.${kind}`) ? "" : `.${kind}`}`;
          const doc = await w.createDoc({ title: docTitle, content, tags: ["daebot", "canvas"] }, sig);
          sendJson(res, 200, { saved: "doc", doc, ...(note ? { note } : {}) }); return true;
        }
        return bad("unknown request");
      } catch (e) {
        if (sig.aborted) return true;
        const m = fromMind(e);
        sendJson(res, m.status, m.body);
        return true;
      }
    },
  };
}
