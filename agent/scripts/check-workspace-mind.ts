// Live check of the Workspace MIND tools against a real MIND (use the MIND sandbox, never production data you care about):
//   MIND_BASE_URL=https://mindapp-sandbox.onrender.com/developer/v1 MIND_API_KEY=... node scripts/check-workspace-mind.ts
// Makes a repo folder with two files, edits one, reads the tree and diff, makes and edits a map and a document, then removes them.
import { createMindClient } from "../src/mind/client.ts";
import { createWorkspaceTools } from "../src/mind/workspace-tools.ts";
import { mindWork } from "../src/mind/workspace.ts";
import type { Config } from "../src/types.ts";

const base = process.env.MIND_BASE_URL ?? "";
const key = process.env.MIND_API_KEY ?? "";
if (!base || !key || /(^|\/\/)(www\.)?m-i-n-d\.ai/.test(base)) { console.error("set MIND_BASE_URL (a sandbox MIND) and MIND_API_KEY"); process.exit(2); }
const client = createMindClient({ mindBaseUrl: base, mindApiKey: key, mindBackendUrl: new URL(base).origin } as unknown as Config);
const tools = Object.fromEntries(createWorkspaceTools({ clientFor: () => client }).map((t) => [t.spec.name, t]));
const ctx = { cwd: "/", sessionId: "check" } as never;
const run = async (tool: string, args: Record<string, unknown>) => { const r = await tools[tool].run(args, ctx); console.log(`${r.ok ? "ok  " : "FAIL"} ${tool} ${args.action}: ${r.output.split("\n").slice(0, 4).join(" / ").slice(0, 260)}`); return r; };
const w = mindWork(client.rest!.bind(client));

const made = await run("mind_repos", { action: "create", name: "daebot-tools-check" });
const repoId = /repo_id ([\w-]+)/.exec(made.output)?.[1];
if (repoId) {
  await run("mind_repos", { action: "write", repo_id: repoId, files: [{ path: "index.html", content: "<h1>check</h1>\n" }, { path: "src/app.js", content: "console.log(1)\n" }] });
  await run("mind_repos", { action: "write", repo_id: repoId, path: "src/app.js", content: "console.log(2)\n" });
  await run("mind_repos", { action: "tree", repo_id: repoId });
  await run("mind_repos", { action: "read", repo_id: repoId, path: "src/app.js" });
  await run("mind_repos", { action: "diff", repo_id: repoId });
  await run("mind_repos", { action: "list" });
  await client.rest!({ method: "DELETE", path: `/folders/${repoId}` }).catch(() => undefined);
}
const m = await run("mind_maps", { action: "create", name: "daebot tools check", nodes: [{ id: "a", title: "Root" }, { id: "b", title: "Child" }], edges: [{ from: "a", to: "b" }] });
const mapId = /\(id ([\w-]+)\)/.exec(m.output)?.[1];
if (mapId) {
  await run("mind_maps", { action: "update", map_id: mapId, nodes: [{ id: "a", title: "Root" }, { id: "b", title: "Child" }, { id: "c", title: "Second child" }], edges: [{ from: "a", to: "b" }, { from: "a", to: "c" }] });
  await run("mind_maps", { action: "get", map_id: mapId });
  await client.rest!({ method: "DELETE", path: `/mindmaps/${mapId}`, root: "backend" }).catch(() => undefined);
}
const d = await run("mind_docs", { action: "create", title: "daebot tools check", content: "first text of the check document" });
const docId = /\(id ([\w-]+)\)/.exec(d.output)?.[1];
if (docId) {
  const u = await run("mind_docs", { action: "update", doc_id: docId, content: "second text of the check document" });
  const nid = /id is now ([\w-]+)/.exec(u.output)?.[1] ?? docId;
  console.log("read back:", (await w.getDoc(nid)).content);
  await client.rest!({ method: "DELETE", path: `/documents/${nid}` }).catch(() => undefined);
}
