// The MIND apps Daebot builds into, for the Workspace's Maps, Docs and Code tabs and the mind_maps / mind_docs / mind_repos tools:
// the signed-in user's own mind maps, documents and repo folders (MIND Repos), always through THEIR OWN MIND key (the client the caller
// hands in). Nothing here holds a key, and nothing here makes anything public: sharing a document is a separate, explicit call
// (shareDoc) that only the Workspace's Publish button makes.
//
// Routes (read from MINDapp, Dec 2026):
//   maps   /mindmaps, /mindmaps/{id}             MIND's API origin (outside /developer/v1), API key accepted (get_authed_user)
//   docs   /developer/v1/documents[/{id}]        GET with include_content, POST create, PATCH update (new id back), POST {id}/share
//   repos  /developer/v1/folders (kind "repo")   /folders/{id}/repo/{tree,file,diff,status,link,pull,jobs/{job},push,create-github,log,branches}
//   sheets /sheets/tables[/{id}[/rows[/{row}]]]   MIND's API origin, API key accepted (get_authed_user)
//   forms  /forms[/{id}[/submissions]]            MIND's API origin, API key accepted
//   life   /developer/v1/life/items[/{id}[/complete]]
import type { MindClient } from "../types.ts";

export type Rest = NonNullable<MindClient["rest"]>;

/** Where the user opens each thing in MIND itself. */
export const MIND_WEB = "https://m-i-n-d.ai";
export const mapUrl = (id: string): string => `${MIND_WEB}/#/mind-map/canvas/${encodeURIComponent(id)}`;
// The Documents portal opens one document with ?doc=<id> and one folder with ?folder=<id> (MINDapp, Dec 2026). A MIND without the deep
// link ignores the param and opens the portal, so these are safe either way.
export const docUrl = (id: string): string => `${MIND_WEB}/#/documents?doc=${encodeURIComponent(id)}`;
export const folderUrl = (id: string): string => `${MIND_WEB}/#/documents?folder=${encodeURIComponent(id)}`;

// ---------------------------------------------------------------- maps

export const MAP_SHAPES = ["rounded", "rect", "pill", "ellipse", "diamond", "hexagon"] as const;
export const MAP_COLORS = ["slate", "blue", "teal", "green", "amber", "purple"] as const;
export interface MapNode { id: string; x: number; y: number; title: string; desc?: string; shape?: string; color?: string }
export interface MapEdge { id: string; from: string; to: string }
export interface MapData { nodes: MapNode[]; edges: MapEdge[]; notes?: unknown[]; camera?: unknown; defaults?: unknown; nextId?: number }
export const MAX_MAP_NODES = 400;
const X_STEP = 300, Y_STEP = 100; // MIND's own generator spacing (mindmap_routes._layout)

const str = (v: unknown, n: number): string => (typeof v === "string" ? v : v === undefined || v === null ? "" : String(v)).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, n);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : undefined);

/** Normalises nodes/edges from a model or the Workspace editor into MIND's map JSON. Nodes without x/y are laid out as a tidy left-to-right
 *  tree (roots at the left), the way MIND's own generator does; an edge to an unknown node is dropped. */
export function mapData(input: { nodes?: unknown; edges?: unknown }, base?: Partial<MapData>): MapData | string {
  const rawNodes = Array.isArray(input.nodes) ? input.nodes : [];
  if (rawNodes.length > MAX_MAP_NODES) return `a map takes at most ${MAX_MAP_NODES} nodes`;
  const nodes: MapNode[] = [];
  const seen = new Set<string>();
  let auto = 1;
  for (const r of rawNodes) {
    const o = (r && typeof r === "object" ? r : { title: r }) as Record<string, unknown>;
    const title = str(o.title ?? o.label ?? o.text, 120);
    if (!title) continue;
    let id = str(o.id, 40).replace(/[^\w-]/g, "");
    while (!id || seen.has(id)) id = `n${auto++}`;
    seen.add(id);
    const shape = MAP_SHAPES.includes(o.shape as never) ? (o.shape as string) : undefined;
    const color = MAP_COLORS.includes(o.color as never) ? (o.color as string) : undefined;
    nodes.push({ id, x: num(o.x) ?? NaN, y: num(o.y) ?? NaN, title, ...(str(o.desc, 600) ? { desc: str(o.desc, 600) } : {}), shape: shape ?? "rounded", color: color ?? "slate" });
  }
  const edges: MapEdge[] = [];
  const pairs = new Set<string>();
  let e = 1;
  for (const r of Array.isArray(input.edges) ? input.edges : []) {
    const o = (r && typeof r === "object" ? r : {}) as Record<string, unknown>;
    const from = str(o.from ?? o.source, 40), to = str(o.to ?? o.target, 40);
    if (!seen.has(from) || !seen.has(to) || from === to || pairs.has(`${from}>${to}`)) continue;
    pairs.add(`${from}>${to}`);
    edges.push({ id: str(o.id, 40) || `e${e++}`, from, to });
  }
  layoutMissing(nodes, edges);
  return { ...(base ?? {}), nodes, edges, nextId: Math.max(Number(base?.nextId) || 0, nodes.length + edges.length + 2) };
}

/** Gives every node without coordinates a place: a tidy tree, x by depth, leaves stacked, parents centred on their children. */
export function layoutMissing(nodes: MapNode[], edges: MapEdge[]): void {
  const missing = nodes.filter((n) => !Number.isFinite(n.x) || !Number.isFinite(n.y));
  if (!missing.length) return;
  const kids = new Map<string, string[]>();
  const hasParent = new Set<string>();
  for (const e of edges) { if (!kids.has(e.from)) kids.set(e.from, []); kids.get(e.from)!.push(e.to); hasParent.add(e.to); }
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const placedFixed = nodes.filter((n) => Number.isFinite(n.x) && Number.isFinite(n.y));
  let row = placedFixed.length ? Math.ceil((Math.max(...placedFixed.map((n) => n.y)) + Y_STEP) / Y_STEP) : 0;
  const done = new Set<string>();
  const place = (id: string, depth: number): number => {
    const n = byId.get(id)!;
    done.add(id);
    const children = (kids.get(id) ?? []).filter((c) => !done.has(c));
    const free = !Number.isFinite(n.x) || !Number.isFinite(n.y);
    if (!children.length) { if (free) { n.x = depth * X_STEP; n.y = row * Y_STEP; row++; } return n.y; }
    const ys = children.map((c) => place(c, depth + 1));
    if (free) { n.x = depth * X_STEP; n.y = Math.round((ys[0] + ys[ys.length - 1]) / 2); }
    return n.y;
  };
  for (const n of nodes) if (!hasParent.has(n.id) && !done.has(n.id)) place(n.id, 0);
  for (const n of nodes) if (!done.has(n.id)) place(n.id, 0); // cycles
}

export interface MapSummary { id: string; name: string; nodes: number; edges: number; updatedAt?: string; role?: string; url: string }
const mapSummary = (m: any): MapSummary => ({ id: String(m.map_id), name: str(m.name, 120) || "Untitled map", nodes: Number(m.node_count) || 0, edges: Number(m.edge_count) || 0, updatedAt: m.updated_at || undefined, role: m.my_role || undefined, url: mapUrl(String(m.map_id)) });

// ---------------------------------------------------------------- docs

export const MAX_DOC_CHARS = 400_000;
export interface DocSummary { id: string; title: string; status?: string; createdAt?: string; preview?: string; url: string }

// ---------------------------------------------------------------- repos

export interface RepoSummary { id: string; name: string; linked: boolean; repo?: { owner: string; name: string; branch?: string } | null; files?: number; url: string }
export interface RepoFile { path: string; doc_id: string; size: number; changed: boolean; new?: boolean; updated_at?: string }

/** A repo-relative path a model or the editor may write: no absolute paths, no "..", no .git, no backslashes. */
export function safeRepoPath(p: unknown): string | undefined {
  const raw = typeof p === "string" ? p.trim() : "";
  if (!raw || raw.length > 400 || raw.includes("\\") || raw.startsWith("/") || /[\u0000-\u001f]/.test(raw)) return undefined;
  const parts = raw.split("/").filter((s) => s && s !== ".");
  if (!parts.length || parts.some((s) => s === ".." || s === ".git")) return undefined;
  return parts.join("/");
}

/** MIND's answer when a route does not exist on this MIND yet (an older deploy): 404 with FastAPI's "Not Found", or 405. */
export const routeMissing = (e: unknown): boolean => {
  const s = (e as { status?: number })?.status;
  const d = (e as { payload?: { detail?: unknown } })?.payload?.detail;
  return s === 405 || (s === 404 && d === "Not Found");
};

const enc = encodeURIComponent;

/** The user's maps, documents and repo folders, through `rest` (their own MIND client). */
export function mindWork(rest: Rest) {
  const api = {
    // ---- maps
    async listMaps(signal?: AbortSignal): Promise<MapSummary[]> {
      const j = (await rest({ method: "GET", path: "/mindmaps", root: "backend" }, signal)) as unknown;
      return (Array.isArray(j) ? j : []).map(mapSummary);
    },
    async getMap(id: string, signal?: AbortSignal): Promise<MapSummary & { data: MapData }> {
      const j = (await rest({ method: "GET", path: `/mindmaps/${enc(id)}`, root: "backend" }, signal)) as any;
      const d = (j?.data ?? {}) as MapData;
      return { ...mapSummary(j), data: { ...d, nodes: Array.isArray(d.nodes) ? d.nodes : [], edges: Array.isArray(d.edges) ? d.edges : [] } };
    },
    async createMap(name: string, data: MapData, signal?: AbortSignal): Promise<MapSummary> {
      const j = await rest({ method: "POST", path: "/mindmaps", root: "backend", body: { name: str(name, 120) || "Untitled map", data }, noRetry: true }, signal);
      return mapSummary(j);
    },
    async updateMap(id: string, patch: { name?: string; data?: MapData }, signal?: AbortSignal): Promise<MapSummary> {
      const body: Record<string, unknown> = {};
      if (patch.name !== undefined) body.name = str(patch.name, 120) || "Untitled map";
      if (patch.data !== undefined) body.data = patch.data;
      return mapSummary(await rest({ method: "PUT", path: `/mindmaps/${enc(id)}`, root: "backend", body }, signal));
    },

    // ---- docs
    async listDocs(o: { q?: string; folderId?: string; page?: number; pageSize?: number } = {}, signal?: AbortSignal): Promise<{ docs: DocSummary[]; total: number }> {
      const query: Record<string, string> = { page: String(o.page ?? 1), page_size: String(Math.min(50, Math.max(1, o.pageSize ?? 20))) };
      if (o.q) query.search = str(o.q, 200);
      if (o.folderId) query.folder_id = o.folderId;
      const j = (await rest({ method: "GET", path: "/documents", query }, signal)) as any;
      const docs: DocSummary[] = (Array.isArray(j?.documents) ? j.documents : []).map((d: any) => ({ id: String(d.id), title: str(d.title, 200) || "Untitled", status: d.status, createdAt: d.created_at, preview: str(d.content_preview, 200) || undefined, url: docUrl(String(d.id)) }));
      return { docs, total: Number(j?.total) || docs.length };
    },
    async getDoc(id: string, signal?: AbortSignal): Promise<DocSummary & { content: string; folderId?: string; tags: string[] }> {
      const j = (await rest({ method: "GET", path: `/documents/${enc(id)}`, query: { include_content: "true" } }, signal)) as any;
      return { id: String(j?.id ?? id), title: str(j?.title, 200) || "Untitled", status: j?.status, createdAt: j?.created_at, content: typeof j?.content === "string" ? j.content : "", folderId: j?.folder_id || undefined, tags: Array.isArray(j?.tags) ? j.tags.map(String) : [], url: docUrl(String(j?.id ?? id)) };
    },
    async createDoc(a: { title: string; content: string; folder?: string; tags?: string[] }, signal?: AbortSignal): Promise<{ id: string; url: string }> {
      const body: Record<string, unknown> = { title: str(a.title, 200) || "Untitled", content: a.content, source: "Daebot Workspace" };
      if (a.folder) body.folder = a.folder;
      if (a.tags?.length) body.tags = a.tags.slice(0, 12);
      const j = (await rest({ method: "POST", path: "/documents", body, noRetry: true, timeoutMs: 120_000 }, signal)) as any;
      const id = String(j?.id ?? j?.document_id ?? j?.doc_id ?? "");
      if (!id) throw new Error("MIND saved the document but sent back no id");
      return { id, url: docUrl(id) };
    },
    /** Replaces a document's text. MIND keeps the old version and gives the edit a NEW id (returned). On a MIND without the update route
     *  the edit is saved as a new document beside the old one (same folder), and `kept` says the old one was not replaced. */
    async updateDoc(id: string, a: { content: string; title?: string }, signal?: AbortSignal): Promise<{ id: string; url: string; kept?: boolean }> {
      try {
        const j = (await rest({ method: "PATCH", path: `/documents/${enc(id)}`, body: { content: a.content, ...(a.title ? { title: str(a.title, 200) } : {}) }, noRetry: true, timeoutMs: 120_000 }, signal)) as any;
        const nid = String(j?.new_doc_id ?? id);
        return { id: nid, url: docUrl(nid) };
      } catch (e) {
        if (!routeMissing(e)) throw e;
        const old = await api.getDoc(id, signal);
        const made = await api.createDoc({ title: a.title || old.title, content: a.content, folder: old.folderId, tags: old.tags }, signal);
        return { ...made, kept: true };
      }
    },
    /** A private-by-default MIND link to one document (anyone with the link can view). Only the Workspace's Publish button calls this. */
    async shareDoc(id: string, signal?: AbortSignal): Promise<{ url: string; shareId?: string }> {
      const j = (await rest({ method: "POST", path: `/documents/${enc(id)}/share`, body: {}, noRetry: true }, signal)) as any;
      const url = typeof j?.share_url === "string" ? j.share_url : "";
      if (!url) throw new Error("MIND made no link for that document");
      return { url, shareId: j?.id };
    },

    // ---- repos (MIND Repos: folders of kind "repo")
    async listRepos(signal?: AbortSignal): Promise<RepoSummary[]> {
      const j = (await rest({ method: "GET", path: "/folders" }, signal)) as any;
      return (Array.isArray(j?.folders) ? j.folders : []).filter((f: any) => f?.kind === "repo").map((f: any) => ({ id: String(f.id), name: str(f.name, 120), linked: !!f.repo, repo: f.repo ? { owner: str(f.repo.owner, 100), name: str(f.repo.name, 100), branch: f.repo.branch || undefined } : null, files: Number(f.document_count) || 0, url: folderUrl(String(f.id)) }));
    },
    async createRepo(name: string, signal?: AbortSignal): Promise<RepoSummary> {
      const j = (await rest({ method: "POST", path: "/folders", body: { name: str(name, 120) || "Untitled repo", kind: "repo" }, noRetry: true }, signal)) as any;
      const f = j?.folder ?? {};
      if (f.kind !== "repo") {
        // An older MIND ignores kind and makes a plain folder: take it away again so nothing stray is left behind.
        if (f.id) await rest({ method: "DELETE", path: `/folders/${enc(String(f.id))}`, noRetry: true }, signal).catch(() => undefined);
        throw Object.assign(new Error("This MIND cannot make repo folders yet (MIND Repos is off or the update has not reached it)."), { code: "repos_unavailable" });
      }
      return { id: String(f.id), name: str(f.name, 120), linked: false, repo: null, files: 0, url: folderUrl(String(f.id)) };
    },
    async tree(id: string, signal?: AbortSignal): Promise<{ name: string; linked: boolean; repo: any; files: RepoFile[]; changed: number }> {
      const j = (await rest({ method: "GET", path: `/folders/${enc(id)}/repo/tree` }, signal)) as any;
      const files: RepoFile[] = Array.isArray(j?.files) ? j.files : [];
      return { name: str(j?.name, 120), linked: !!j?.linked, repo: j?.repo ?? null, files, changed: Number(j?.changed_count) || files.filter((f) => f.changed).length };
    },
    async readFile(id: string, path: string, signal?: AbortSignal): Promise<{ path: string; content: string; changed: boolean }> {
      const j = (await rest({ method: "GET", path: `/folders/${enc(id)}/repo/file`, query: { path } }, signal)) as any;
      return { path: String(j?.path ?? path), content: typeof j?.content === "string" ? j.content : "", changed: !!j?.changed };
    },
    async writeFile(id: string, path: string, content: string, signal?: AbortSignal): Promise<{ path: string; created: boolean }> {
      // base64: MIND's edge rejects request bodies that look like code; the route decodes content_b64 server-side.
      const j = (await rest({ method: "PUT", path: `/folders/${enc(id)}/repo/file`, body: { path, content_b64: Buffer.from(content, "utf8").toString("base64") }, timeoutMs: 60_000 }, signal)) as any;
      return { path: String(j?.path ?? path), created: !!j?.created };
    },
    async diff(id: string, path?: string, signal?: AbortSignal): Promise<{ linked: boolean; files: { path: string; status: string; diff: string }[] }> {
      const j = (await rest({ method: "GET", path: `/folders/${enc(id)}/repo/diff`, ...(path ? { query: { path } } : {}), timeoutMs: 60_000 }, signal)) as any;
      return { linked: !!j?.linked, files: Array.isArray(j?.files) ? j.files : [] };
    },
    async link(id: string, a: { owner: string; name: string; branch?: string }, signal?: AbortSignal): Promise<unknown> {
      return rest({ method: "POST", path: `/folders/${enc(id)}/repo/link`, body: { owner: str(a.owner, 100), name: str(a.name, 100), ...(a.branch ? { branch: str(a.branch, 200) } : {}) }, noRetry: true }, signal);
    },
    /** Pulls the linked GitHub branch into the folder and waits (up to ~2 minutes) for the job to finish. */
    async pull(id: string, signal?: AbortSignal, waitMs = 120_000, pollMs = 2000): Promise<{ status: string; result?: any; error?: string }> {
      const j = (await rest({ method: "POST", path: `/folders/${enc(id)}/repo/pull`, body: {}, noRetry: true }, signal)) as any;
      const job = String(j?.job_id ?? "");
      if (!job) return { status: "unknown" };
      const until = Date.now() + waitMs;
      for (;;) {
        const s = (await rest({ method: "GET", path: `/folders/${enc(id)}/repo/jobs/${enc(job)}` }, signal)) as any;
        if (s?.status === "completed" || s?.status === "done" || s?.status === "failed" || s?.status === "error" || Date.now() > until) return { status: String(s?.status ?? "unknown"), result: s?.result, error: s?.error || undefined };
        await new Promise((r) => setTimeout(r, pollMs));
      }
    },
    async push(id: string, message: string, paths?: string[], signal?: AbortSignal): Promise<{ committed: boolean; commitSha?: string; files?: number; url?: string; reason?: string; firstCommit?: boolean }> {
      const j = (await rest({ method: "POST", path: `/folders/${enc(id)}/repo/push`, body: { message: str(message, 300), ...(paths?.length ? { paths } : {}) }, noRetry: true, timeoutMs: 120_000 }, signal)) as any;
      return { committed: !!j?.committed, commitSha: j?.commit_sha, files: j?.files_pushed, url: j?.html_url, reason: j?.reason, firstCommit: !!j?.first_commit };
    },
    /** Makes a new, EMPTY GitHub repo through the user's connected GitHub (private unless asked) and links the repo folder to it. Its files
     *  go up as the first commit on the next push. */
    async createGithub(id: string, a: { name?: string; private?: boolean; description?: string; org?: string } = {}, signal?: AbortSignal): Promise<{ owner: string; name: string; branch: string; private: boolean; url: string }> {
      const body: Record<string, unknown> = { private: a.private !== false };
      if (a.name) body.name = str(a.name, 100);
      if (a.description) body.description = str(a.description, 350);
      if (a.org) body.org = str(a.org, 100);
      const j = (await rest({ method: "POST", path: `/folders/${enc(id)}/repo/create-github`, body, noRetry: true, timeoutMs: 60_000 }, signal)) as any;
      const r = j?.repo ?? {};
      return { owner: str(r.owner, 100), name: str(r.name, 100), branch: str(r.default_branch, 200) || "main", private: r.private !== false, url: str(r.html_url, 300) };
    },
    async log(id: string, limit = 30, signal?: AbortSignal): Promise<{ branch: string; commits: { sha: string; message: string; author: string; date?: string; url?: string; synced: boolean }[] }> {
      const j = (await rest({ method: "GET", path: `/folders/${enc(id)}/repo/log`, query: { limit: String(Math.max(1, Math.min(100, limit))) }, timeoutMs: 30_000 }, signal)) as any;
      return { branch: str(j?.branch, 200), commits: (Array.isArray(j?.commits) ? j.commits : []).map((c: any) => ({ sha: str(c.sha, 64), message: str(c.message, 2000), author: str(c.author, 100), date: c.date || undefined, url: c.url || undefined, synced: !!c.synced })) };
    },
    /** The repos of the GitHub the user connected in MIND (owner/name, private, default branch), newest first as MIND lists them.
     *  connected:false when GitHub is not connected in MIND. */
    async githubRepos(q = "", limit = 100, signal?: AbortSignal): Promise<{ connected: boolean; total: number; repos: { full: string; owner: string; name: string; private: boolean; branch: string; url: string }[] }> {
      let j: any;
      try { j = await rest({ method: "GET", path: "/integrations/github/resources", query: { kind: "files", ...(q ? { q: str(q, 100) } : {}), limit: String(Math.max(1, Math.min(200, limit))) }, timeoutMs: 30_000 }, signal); }
      catch (e) {
        const st = Number((e as { status?: number })?.status);
        if (st === 409 || st === 400 || (st === 404 && !routeMissing(e)) || /not connected|connect it/i.test(String((e as Error)?.message))) return { connected: false, total: 0, repos: [] };
        throw e;
      }
      const repos = (Array.isArray(j?.resources) ? j.resources : []).filter((r: any) => typeof r?.id === "string" && r.id.includes("/")).map((r: any) => {
        const [owner, name] = String(r.id).split("/");
        return { full: `${owner}/${name}`, owner: str(owner, 100), name: str(name, 100), private: r.private !== false, branch: str(r.default_branch, 200) || "main", url: `https://github.com/${enc(owner)}/${enc(name)}` };
      });
      return { connected: true, total: Number(j?.total) || repos.length, repos };
    },
    /** A GitHub repo brought into MIND: a new repo folder, linked to owner/name (its default branch unless given), then pulled. */
    async importGithub(a: { owner: string; name: string; branch?: string; folderName?: string }, signal?: AbortSignal): Promise<{ repo: RepoSummary; pull: { status: string; result?: any; error?: string } }> {
      const repo = await api.createRepo(a.folderName || a.name, signal);
      await api.link(repo.id, { owner: a.owner, name: a.name, branch: a.branch }, signal);
      const pull = await api.pull(repo.id, signal);
      return { repo: { ...repo, linked: true, repo: { owner: a.owner, name: a.name, branch: a.branch } }, pull };
    },
    async branches(id: string, signal?: AbortSignal): Promise<{ branch: string; defaultBranch?: string; branches: { name: string; sha: string; current: boolean; default: boolean; protected: boolean }[] }> {
      const j = (await rest({ method: "GET", path: `/folders/${enc(id)}/repo/branches`, timeoutMs: 30_000 }, signal)) as any;
      return { branch: str(j?.branch, 200), defaultBranch: j?.default_branch || undefined, branches: (Array.isArray(j?.branches) ? j.branches : []).map((b: any) => ({ name: str(b.name, 200), sha: str(b.sha, 64), current: !!b.current, default: !!b.default, protected: !!b.protected })) };
    },
  };
  return api;
}
export type MindWork = ReturnType<typeof mindWork>;

// ---------------------------------------------------------------- Sheets, Forms, LIFE (edited in place in the Workspace's Apps tab)

export const SHEET_COLUMN_TYPES = ["text", "number", "checkbox", "select", "date", "url"] as const;
export const FORM_FIELD_TYPES = ["short_text", "long_text", "email", "phone", "number", "select", "multi_select", "date", "checkbox"] as const;
export const LIFE_STATUSES = ["thought", "ready", "action", "active_mind", "completed"] as const;
export const LIFE_PRIORITIES = ["none", "low", "medium", "high", "urgent"] as const;
export const MAX_ROWS_PAGE = 200;

export interface SheetColumn { id: string; name: string; type: string; options?: string[]; position?: number }
export interface SheetTable { id: string; name: string; columns: SheetColumn[]; rowCount: number; url: string }
export interface SheetRow { id: string; cells: Record<string, unknown>; position?: number }
export interface FormField { field_id?: string; label: string; type: string; required?: boolean; options?: string[]; placeholder?: string | null; maps_to?: string | null }
export interface FormDef { id: string; name: string; slug: string; description?: string; fields: FormField[]; published: boolean; submissions: number; publicUrl: string; url: string; settings?: Record<string, unknown> }
export interface LifeItem { id: string; title: string; description?: string; status: string; priority: string; type: string; dueDate?: string; parentId?: string; done: boolean; updatedAt?: string; tags: string[]; url: string }

export const sheetsUrl = (): string => `${MIND_WEB}/#/sheets`;
export const formsUrl = (): string => `${MIND_WEB}/#/apps`;
export const lifeUrl = (): string => `${MIND_WEB}/#/life`;
export const formPublicUrl = (slug: string): string => `${MIND_WEB}/#/f/${encodeURIComponent(slug)}`;

const sheetTable = (t: any): SheetTable => ({
  id: String(t?.id ?? ""), name: str(t?.name, 120) || "Untitled table",
  columns: (Array.isArray(t?.columns) ? t.columns : []).map((c: any) => ({ id: String(c.id), name: str(c.name, 120), type: str(c.type, 20) || "text", ...(Array.isArray(c.options) && c.options.length ? { options: c.options.map((o: unknown) => str(o, 120)) } : {}), position: Number(c.position) || 0 })).sort((a: SheetColumn, b: SheetColumn) => (a.position ?? 0) - (b.position ?? 0)),
  rowCount: Number(t?.row_count) || 0, url: sheetsUrl(),
});
const formDef = (f: any): FormDef => ({
  id: String(f?.form_id ?? ""), name: str(f?.name, 200) || "Untitled form", slug: str(f?.slug, 200), description: str(f?.description, 2000) || undefined,
  fields: (Array.isArray(f?.fields) ? f.fields : []).map((x: any) => ({ field_id: x.field_id, label: str(x.label, 300), type: str(x.type, 20) || "short_text", required: !!x.required, options: Array.isArray(x.options) ? x.options.map((o: unknown) => str(o, 200)) : [], placeholder: x.placeholder ?? null, maps_to: x.maps_to ?? null })),
  published: f?.is_published !== false, submissions: Number(f?.submission_count) || 0, publicUrl: formPublicUrl(str(f?.slug, 200)), url: formsUrl(), settings: f?.settings && typeof f.settings === "object" ? f.settings : undefined,
});
const lifeItem = (i: any): LifeItem => ({
  id: String(i?.item_id ?? ""), title: str(i?.title, 300) || "Untitled", description: str(i?.description, 5000) || undefined, status: str(i?.status, 40) || "thought", priority: str(i?.priority, 20) || "medium",
  type: str(i?.item_type, 20) || "outcome", dueDate: i?.due_date || undefined, parentId: i?.parent_id || undefined, done: !!i?.is_completed || i?.status === "completed", updatedAt: i?.updated_at || undefined,
  tags: Array.isArray(i?.tags) ? i.tags.map((t: unknown) => str(t, 60)) : [], url: lifeUrl(),
});

/** Normalises form fields from a model or the editor: a label each, a known type, options only where they mean something. */
export function formFields(raw: unknown): FormField[] | string {
  if (!Array.isArray(raw)) return "fields must be a list";
  if (raw.length > 60) return "a form takes at most 60 fields";
  const out: FormField[] = [];
  for (const r of raw) {
    const o = (r && typeof r === "object" ? r : { label: r }) as Record<string, unknown>;
    const label = str(o.label ?? o.name ?? o.question, 300);
    if (!label) continue;
    const type = FORM_FIELD_TYPES.includes(o.type as never) ? String(o.type) : "short_text";
    const options = Array.isArray(o.options) ? o.options.map((x) => str(x, 200)).filter(Boolean).slice(0, 50) : [];
    if ((type === "select" || type === "multi_select") && !options.length) return `"${label}" is a ${type} field and needs options`;
    out.push({ ...(typeof o.field_id === "string" && o.field_id ? { field_id: o.field_id } : {}), label, type, required: !!o.required, options: type === "select" || type === "multi_select" ? options : [], ...(str(o.placeholder, 200) ? { placeholder: str(o.placeholder, 200) } : {}), ...(typeof o.maps_to === "string" && ["name", "email", "phone", "company", "notes"].includes(o.maps_to) ? { maps_to: o.maps_to } : {}) });
  }
  return out;
}

/** The user's Sheets, Forms and LIFE items, through `rest` (their own MIND client). Nothing here publishes: a form is created unpublished. */
export function mindApps(rest: Rest) {
  const api = {
    // ---- sheets
    async listTables(signal?: AbortSignal): Promise<SheetTable[]> {
      const j = (await rest({ method: "GET", path: "/sheets/tables", root: "backend" }, signal)) as any;
      return (Array.isArray(j?.tables) ? j.tables : []).map(sheetTable);
    },
    async getTable(id: string, signal?: AbortSignal): Promise<SheetTable> {
      try { return sheetTable(await rest({ method: "GET", path: `/sheets/tables/${enc(id)}`, root: "backend" }, signal)); }
      catch (e) {
        // A MIND without GET /sheets/tables/{id} yet: find it in the list.
        if (!routeMissing(e)) throw e;
        const t = (await api.listTables(signal)).find((x) => x.id === id);
        if (!t) throw Object.assign(new Error("Table not found"), { status: 404 });
        return t;
      }
    },
    async rows(id: string, o: { limit?: number; offset?: number } = {}, signal?: AbortSignal): Promise<{ rows: SheetRow[]; total: number }> {
      const j = (await rest({ method: "GET", path: `/sheets/tables/${enc(id)}/rows`, root: "backend", query: { limit: String(Math.max(1, Math.min(MAX_ROWS_PAGE, o.limit ?? 100))), offset: String(Math.max(0, o.offset ?? 0)) } }, signal)) as any;
      return { rows: (Array.isArray(j?.rows) ? j.rows : []).map((r: any) => ({ id: String(r.id), cells: r.cells && typeof r.cells === "object" ? r.cells : {}, position: Number(r.position) || 0 })), total: Number(j?.total) || 0 };
    },
    async createTable(name: string, columns?: { name: string; type?: string; options?: string[] }[], signal?: AbortSignal): Promise<SheetTable> {
      const body: Record<string, unknown> = { name: str(name, 120) || "Untitled table" };
      if (columns?.length) body.columns = columns.slice(0, 50).map((c) => ({ name: str(c.name, 120), type: SHEET_COLUMN_TYPES.includes(c.type as never) ? c.type : "text", ...(c.options?.length ? { options: c.options.slice(0, 50).map((o) => str(o, 120)) } : {}) }));
      return sheetTable(await rest({ method: "POST", path: "/sheets/tables", root: "backend", body, noRetry: true }, signal));
    },
    async addColumn(id: string, c: { name: string; type?: string; options?: string[] }, signal?: AbortSignal): Promise<SheetTable> {
      return sheetTable(await rest({ method: "POST", path: `/sheets/tables/${enc(id)}/columns`, root: "backend", body: { name: str(c.name, 120), type: SHEET_COLUMN_TYPES.includes(c.type as never) ? c.type : "text", ...(c.options?.length ? { options: c.options.slice(0, 50) } : {}) }, noRetry: true }, signal));
    },
    async addRow(id: string, cells: Record<string, unknown>, signal?: AbortSignal): Promise<SheetRow> {
      const r = (await rest({ method: "POST", path: `/sheets/tables/${enc(id)}/rows`, root: "backend", body: { cells }, noRetry: true }, signal)) as any;
      return { id: String(r?.id), cells: r?.cells ?? {}, position: Number(r?.position) || 0 };
    },
    async updateRow(id: string, rowId: string, cells: Record<string, unknown>, signal?: AbortSignal): Promise<SheetRow> {
      const r = (await rest({ method: "PATCH", path: `/sheets/tables/${enc(id)}/rows/${enc(rowId)}`, root: "backend", body: { cells } }, signal)) as any;
      return { id: String(r?.id ?? rowId), cells: r?.cells ?? {}, position: Number(r?.position) || 0 };
    },
    async deleteRow(id: string, rowId: string, signal?: AbortSignal): Promise<void> {
      await rest({ method: "DELETE", path: `/sheets/tables/${enc(id)}/rows/${enc(rowId)}`, root: "backend", noRetry: true }, signal);
    },

    // ---- forms
    async listForms(signal?: AbortSignal): Promise<FormDef[]> {
      const j = (await rest({ method: "GET", path: "/forms", root: "backend" }, signal)) as any;
      return (Array.isArray(j) ? j : []).map(formDef);
    },
    async getForm(id: string, signal?: AbortSignal): Promise<FormDef> {
      return formDef(await rest({ method: "GET", path: `/forms/${enc(id)}`, root: "backend" }, signal));
    },
    /** A new form, UNPUBLISHED: nobody can fill it until the user publishes it (the Workspace's Publish, or MIND). */
    async createForm(a: { name: string; description?: string; fields: FormField[] }, signal?: AbortSignal): Promise<FormDef> {
      const made = formDef(await rest({ method: "POST", path: "/forms", root: "backend", body: { name: str(a.name, 200) || "Untitled form", ...(a.description ? { description: str(a.description, 2000) } : {}), fields: a.fields }, noRetry: true }, signal));
      // MIND publishes a new form by default: take it back down so making a form never opens it to the public by itself.
      if (made.published) return formDef(await rest({ method: "PATCH", path: `/forms/${enc(made.id)}`, root: "backend", body: { is_published: false } }, signal));
      return made;
    },
    async updateForm(id: string, patch: { name?: string; description?: string; fields?: FormField[]; published?: boolean }, signal?: AbortSignal): Promise<FormDef> {
      const body: Record<string, unknown> = {};
      if (patch.name !== undefined) body.name = str(patch.name, 200) || "Untitled form";
      if (patch.description !== undefined) body.description = str(patch.description, 2000);
      if (patch.fields !== undefined) body.fields = patch.fields;
      if (patch.published !== undefined) body.is_published = !!patch.published;
      return formDef(await rest({ method: "PATCH", path: `/forms/${enc(id)}`, root: "backend", body }, signal));
    },
    async submissions(id: string, signal?: AbortSignal): Promise<{ id: string; createdAt?: string; data: Record<string, unknown> }[]> {
      const j = (await rest({ method: "GET", path: `/forms/${enc(id)}/submissions`, root: "backend" }, signal)) as any;
      return (Array.isArray(j) ? j : []).map((x: any) => ({ id: String(x.submission_id ?? x.id ?? ""), createdAt: x.created_at || undefined, data: x.data && typeof x.data === "object" ? x.data : {} }));
    },

    // ---- LIFE
    async listLife(o: { q?: string; status?: string; type?: string; parentId?: string; includeDone?: boolean; limit?: number } = {}, signal?: AbortSignal): Promise<{ items: LifeItem[]; total: number }> {
      const query: Record<string, string> = { limit: String(Math.max(1, Math.min(200, o.limit ?? 50))), include_completed: String(!!o.includeDone) };
      if (o.q) query.q = str(o.q, 100);
      if (o.status && LIFE_STATUSES.includes(o.status as never)) query.status = o.status;
      if (o.type === "project" || o.type === "outcome") query.item_type = o.type;
      if (o.parentId) query.parent_id = o.parentId;
      const j = (await rest({ method: "GET", path: "/life/items", query }, signal)) as any;
      let items: LifeItem[] = (Array.isArray(j?.items) ? j.items : []).map(lifeItem);
      // A MIND without ?q= returns everything: filter here so a search still means a search.
      if (o.q) { const n = o.q.toLowerCase(); items = items.filter((i) => i.title.toLowerCase().includes(n)); }
      return { items, total: o.q ? items.length : Number(j?.total) || items.length };
    },
    async getLife(id: string, signal?: AbortSignal): Promise<LifeItem> {
      return lifeItem(await rest({ method: "GET", path: `/life/items/${enc(id)}` }, signal));
    },
    async createLife(a: { title: string; description?: string; status?: string; priority?: string; dueDate?: string; type?: string; parentId?: string }, signal?: AbortSignal): Promise<LifeItem> {
      const body: Record<string, unknown> = { title: str(a.title, 300) };
      if (a.description) body.description = str(a.description, 5000);
      if (a.status && LIFE_STATUSES.includes(a.status as never) && a.status !== "completed") body.status = a.status;
      if (a.priority && LIFE_PRIORITIES.includes(a.priority as never)) body.priority = a.priority;
      if (a.dueDate && /^\d{4}-\d{2}-\d{2}/.test(a.dueDate)) body.due_date = a.dueDate.slice(0, 10);
      if (a.type === "project" || a.type === "outcome") body.item_type = a.type;
      if (a.parentId) body.parent_id = a.parentId;
      return lifeItem(await rest({ method: "POST", path: "/life/items", body, noRetry: true }, signal));
    },
    async updateLife(id: string, p: { title?: string; description?: string; status?: string; priority?: string; dueDate?: string | null }, signal?: AbortSignal): Promise<LifeItem> {
      const body: Record<string, unknown> = {};
      if (p.title !== undefined) body.title = str(p.title, 300);
      if (p.description !== undefined) body.description = str(p.description, 5000);
      if (p.status && LIFE_STATUSES.includes(p.status as never)) body.status = p.status;
      if (p.priority && LIFE_PRIORITIES.includes(p.priority as never)) body.priority = p.priority;
      if (p.dueDate !== undefined) body.due_date = p.dueDate && /^\d{4}-\d{2}-\d{2}/.test(p.dueDate) ? p.dueDate.slice(0, 10) : null;
      return lifeItem(await rest({ method: "PATCH", path: `/life/items/${enc(id)}`, body }, signal));
    },
    async completeLife(id: string, signal?: AbortSignal): Promise<void> {
      await rest({ method: "POST", path: `/life/items/${enc(id)}/complete`, body: {}, noRetry: true }, signal);
    },
  };
  return api;
}
export type MindApps = ReturnType<typeof mindApps>;

/** The other MIND apps the Workspace's Apps tab lists, with where each opens. */
export const MIND_APPS = [
  { key: "sheets", name: "Sheets", what: "Tables you and your agents keep: lists, trackers, small databases.", url: `${MIND_WEB}/#/sheets` },
  { key: "forms", name: "Forms", what: "Forms that collect answers into MIND.", url: `${MIND_WEB}/#/apps` },
  { key: "calendar", name: "Calendar", what: "Your MIND calendar, with Google and Apple events synced in.", url: "https://cal.m-i-n-d.ai" },
  { key: "life", name: "LIFE", what: "Focuses, projects and tasks.", url: `${MIND_WEB}/#/life` },
  { key: "crm", name: "CRM", what: "People and companies, with their history.", url: `${MIND_WEB}/#/crm` },
  { key: "mail", name: "Mail", what: "MIND Mail over your connected inbox.", url: `${MIND_WEB}/#/email` },
  { key: "sign", name: "Sign", what: "Send documents for signature.", url: `${MIND_WEB}/#/mindsign` },
  { key: "budget", name: "Budget", what: "MoneyMIND: accounts, spending, budget.", url: `${MIND_WEB}/#/budget` },
  { key: "library", name: "Library", what: "Your bookshelf and reading notes.", url: `${MIND_WEB}/#/library` },
] as const;

export interface AppSummary { key: string; name: string; what: string; url: string; line?: string; items?: { title: string; url?: string }[] }

/** Every MIND app with a one-line live summary where MIND answers quickly (best effort: an app that fails is listed without one). */
export async function appsOverview(rest: Rest, today: string, signal?: AbortSignal): Promise<AppSummary[]> {
  const quick = <T>(p: Promise<T>): Promise<T | undefined> => Promise.race([p.catch(() => undefined), new Promise<undefined>((r) => setTimeout(() => r(undefined), 6000))]);
  const [sheets, forms, cal, life, crm] = await Promise.all([
    quick(rest({ method: "GET", path: "/sheets/tables", root: "backend", timeoutMs: 6000 }, signal)) as Promise<any>,
    quick(rest({ method: "GET", path: "/forms", root: "backend", timeoutMs: 6000 }, signal)) as Promise<any>,
    quick(rest({ method: "GET", path: "/life/calendar", query: { start_date: today, end_date: today }, timeoutMs: 6000 }, signal)) as Promise<any>,
    quick(rest({ method: "GET", path: "/life/stats", timeoutMs: 6000 }, signal)) as Promise<any>,
    quick(rest({ method: "GET", path: "/crm/contacts", query: { page_size: "1" }, timeoutMs: 6000 }, signal)) as Promise<any>,
  ]);
  const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
  return MIND_APPS.map((a) => {
    const out: AppSummary = { ...a };
    if (a.key === "sheets" && Array.isArray(sheets?.tables)) { out.line = n(sheets.tables.length, "table"); out.items = sheets.tables.slice(0, 5).map((t: any) => ({ title: str(t.name, 80) || "Untitled table" })); }
    if (a.key === "forms" && Array.isArray(forms)) { out.line = n(forms.length, "form"); out.items = forms.slice(0, 5).map((f: any) => ({ title: str(f.title ?? f.name, 80) || "Untitled form" })); }
    if (a.key === "calendar" && Array.isArray(cal?.events)) { out.line = cal.events.length ? `${n(cal.events.length, "event")} today` : "Nothing scheduled today"; out.items = cal.events.slice(0, 5).map((e: any) => ({ title: `${str(e.start_time, 25).slice(11, 16) || "All day"} ${str(e.title, 70)}`.trim() })); }
    if (a.key === "life" && life && typeof life.total_items === "number") { const open = Object.entries((life.status_counts ?? {}) as Record<string, number>).filter(([k]) => !/done|complete/i.test(k)).reduce((x, [, v]) => x + (Number(v) || 0), 0); out.line = `${n(life.total_items, "item")}, ${open} open`; }
    if (a.key === "crm" && crm && Number.isFinite(Number(crm.total))) out.line = n(Number(crm.total), "contact");
    return out;
  });
}
