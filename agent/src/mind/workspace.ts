// The MIND apps Daebot builds into, for the Workspace's Maps, Docs and Code tabs and the mind_maps / mind_docs / mind_repos tools:
// the signed-in user's own mind maps, documents and repo folders (MIND Repos), always through THEIR OWN MIND key (the client the caller
// hands in). Nothing here holds a key, and nothing here makes anything public: sharing a document is a separate, explicit call
// (shareDoc) that only the Workspace's Publish button makes.
//
// Routes (read from MINDapp, Dec 2026):
//   maps   /mindmaps, /mindmaps/{id}             MIND's API origin (outside /developer/v1), API key accepted (get_authed_user)
//   docs   /developer/v1/documents[/{id}]        GET with include_content, POST create, PATCH update (new id back), POST {id}/share
//   repos  /developer/v1/folders (kind "repo")   /folders/{id}/repo/{tree,file,diff,status,link,pull,jobs/{job},push}
import type { MindClient } from "../types.ts";

export type Rest = NonNullable<MindClient["rest"]>;

/** Where the user opens each thing in MIND itself. */
export const MIND_WEB = "https://m-i-n-d.ai";
export const mapUrl = (id: string): string => `${MIND_WEB}/#/mind-map/canvas/${encodeURIComponent(id)}`;
// The Documents portal has no deep link to one document or folder yet: these open the portal (the id is kept for when it does).
export const docUrl = (_id: string): string => `${MIND_WEB}/#/documents`;
export const folderUrl = (_id: string): string => `${MIND_WEB}/#/documents`;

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
    async push(id: string, message: string, paths?: string[], signal?: AbortSignal): Promise<{ committed: boolean; commitSha?: string; files?: number; url?: string; reason?: string }> {
      const j = (await rest({ method: "POST", path: `/folders/${enc(id)}/repo/push`, body: { message: str(message, 300), ...(paths?.length ? { paths } : {}) }, noRetry: true, timeoutMs: 120_000 }, signal)) as any;
      return { committed: !!j?.committed, commitSha: j?.commit_sha, files: j?.files_pushed, url: j?.html_url, reason: j?.reason };
    },
  };
  return api;
}
export type MindWork = ReturnType<typeof mindWork>;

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
