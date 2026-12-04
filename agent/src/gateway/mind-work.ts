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
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Runtime } from "../types.ts";
import { appsOverview, mapData, mindWork, safeRepoPath, MAX_DOC_CHARS, type MapData } from "../mind/workspace.ts";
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
          return bad("unknown repo request");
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
