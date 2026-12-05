// Dev only: an in-memory MIND for the Workspace's Maps, Docs and Code tabs (gateway/mind-work.ts) on the dev-fake gateway, shaped like the
// real routes (MINDapp mindmap_routes.py and developer_routes.py). No account, nothing leaves this process.
type Req = { method: string; path: string; query?: Record<string, string>; body?: unknown; root?: string };

export function fakeMindWork(now = Date.now()): (r: Req) => Promise<unknown> | undefined {
  const iso = (minAgo: number) => new Date(now - minAgo * 60_000).toISOString();
  const maps = new Map<string, any>([
    ["map-launch", { map_id: "map-launch", name: "Q1 launch plan", my_role: "owner", updated_at: iso(40), data: {
      nodes: [
        { id: "n1", x: 0, y: 150, title: "Q1 launch", shape: "rounded", color: "purple" },
        { id: "n2", x: 300, y: 0, title: "Website refresh", color: "blue" }, { id: "n3", x: 300, y: 150, title: "Press list", color: "teal" },
        { id: "n4", x: 300, y: 300, title: "Launch webinar", color: "amber" }, { id: "n5", x: 600, y: 0, title: "Pricing page copy", color: "slate" },
        { id: "n6", x: 600, y: 100, title: "Hero image", color: "green" },
      ],
      edges: [{ id: "e1", from: "n1", to: "n2" }, { id: "e2", from: "n1", to: "n3" }, { id: "e3", from: "n1", to: "n4" }, { id: "e4", from: "n2", to: "n5" }, { id: "e5", from: "n2", to: "n6" }],
      notes: [], camera: null, nextId: 12,
    } }],
  ]);
  const docs = new Map<string, any>([
    ["doc-brief", { id: "doc-brief", title: "Launch brief", status: "PROCESSED", created_at: iso(90), folder_id: null, tags: [], content: "# Launch brief\n\n**Goal:** 200 qualified sign-ups in the first two weeks.\n\n## Channels\n- Webinar on the 14th\n- Press list (12 outlets)\n- Founder posts, three a week\n\n## Owners\n| Area | Owner |\n|---|---|\n| Site | Maya |\n| Press | Sam |\n" }],
    ["doc-page", { id: "doc-page", title: "Pricing one-pager.html", status: "PROCESSED", created_at: iso(300), folder_id: null, tags: [], content: "<!doctype html><html><body style=\"font-family:system-ui;padding:24px\"><h1>Pricing</h1><p>Three plans. Cancel any time.</p></body></html>" }],
  ]);
  const folders = new Map<string, any>([["repo-site", { id: "repo-site", name: "launch-site", kind: "repo", repo: { owner: "acme", name: "launch-site", branch: "main", last_synced_sha: "abc1234" } }]]);
  const files = new Map<string, Map<string, { content: string; base: string | null }>>([["repo-site", new Map([
    ["index.html", { content: "<!doctype html>\n<html>\n  <head><link rel=\"stylesheet\" href=\"style.css\"></head>\n  <body><h1>Launch</h1><script src=\"app.js\"></script></body>\n</html>\n", base: "<!doctype html>\n<html>\n  <head><link rel=\"stylesheet\" href=\"style.css\"></head>\n  <body><h1>Launch</h1><script src=\"app.js\"></script></body>\n</html>\n" }],
    ["style.css", { content: "body { font-family: system-ui; margin: 40px; }\nh1 { color: #dc3030; }\n", base: "body { font-family: system-ui; margin: 40px; }\nh1 { color: #333; }\n" }],
    ["src/app.js", { content: "document.querySelector('h1').textContent += ' day';\n", base: null }],
  ])]]);
  let seq = 1;
  const nf = () => Object.assign(new Error("MIND dev: HTTP 404 Not Found"), { status: 404, payload: { detail: "Not Found" } });
  const sum = (m: any) => ({ map_id: m.map_id, name: m.name, node_count: m.data.nodes.length, edge_count: m.data.edges.length, my_role: "owner", updated_at: m.updated_at });
  const tree = (id: string) => [...(files.get(id) ?? new Map()).entries()].map(([path, f]) => ({ path, doc_id: `${id}:${path}`, size: f.content.length, changed: f.base !== f.content, new: f.base === null }));
  const diff = (path: string, a: string, b: string) => {
    const al = a.split("\n"), bl = b.split("\n");
    return `--- ${a ? `a/${path}` : "/dev/null"}\n+++ b/${path}\n@@ -1,${al.length} +1,${bl.length} @@\n${al.filter((l) => !bl.includes(l)).map((l) => `-${l}`).join("\n")}\n${bl.filter((l) => !al.includes(l)).map((l) => `+${l}`).join("\n")}\n`;
  };
  return (r) => {
    const b = (r.body ?? {}) as any;
    if (r.root === "backend" && r.path === "/sheets/tables") return Promise.resolve({ tables: [{ name: "Leads" }, { name: "Press list" }, { name: "Launch checklist" }] });
    if (r.root === "backend" && r.path === "/forms") return Promise.resolve([{ title: "Webinar sign-up" }]);
    if (r.path === "/life/calendar") return Promise.resolve({ events: [{ start_time: `${r.query?.start_date}T10:00:00-05:00`, title: "Launch standup" }, { start_time: `${r.query?.start_date}T14:30:00-05:00`, title: "Press call with Sam" }] });
    if (r.path === "/life/stats") return Promise.resolve({ total_items: 42, status_counts: { todo: 12, in_progress: 5, done: 25 }, completion_rate: 0.6 });
    if (r.path === "/crm/contacts") return Promise.resolve({ contacts: [], total: 318 });
    if (r.root === "backend" && r.path.startsWith("/mindmaps")) {
      return (async () => {
        if (r.path === "/mindmaps" && r.method === "GET") return [...maps.values()].map(sum);
        if (r.path === "/mindmaps" && r.method === "POST") { const id = `map-${seq++}`; const m = { map_id: id, name: b.name, updated_at: new Date().toISOString(), data: b.data }; maps.set(id, m); return { ...sum(m), data: m.data }; }
        const id = decodeURIComponent(r.path.slice("/mindmaps/".length));
        const m = maps.get(id); if (!m) throw nf();
        if (r.method === "PUT") { if (b.name) m.name = b.name; if (b.data) m.data = b.data; m.updated_at = new Date().toISOString(); }
        return { ...sum(m), data: m.data };
      })();
    }
    if (r.path === "/documents" && r.method === "GET") return (async () => { const q = (r.query?.search ?? "").toLowerCase(); const list = [...docs.values()].filter((d) => !q || d.title.toLowerCase().includes(q) || d.content.toLowerCase().includes(q)); return { documents: list.map((d) => ({ id: d.id, title: d.title, status: d.status, created_at: d.created_at, content_preview: d.content.slice(0, 120) })), total: list.length }; })();
    if (r.path === "/documents" && r.method === "POST") return (async () => { const id = `doc-${seq++}`; docs.set(id, { id, title: b.title, content: b.content, status: "PROCESSING", created_at: new Date().toISOString(), tags: b.tags ?? [] }); return { id, title: b.title }; })();
    const dm = /^\/documents\/([^/]+)(\/share)?$/.exec(r.path);
    if (dm) return (async () => {
      const d = docs.get(decodeURIComponent(dm[1])); if (!d) throw nf();
      if (dm[2]) return { id: `sh-${d.id}`, share_url: `https://m-i-n-d.ai/#/shared/dev-${d.id}`, is_link: true };
      if (r.method === "PATCH") { const nid = `doc-${seq++}`; docs.delete(d.id); docs.set(nid, { ...d, id: nid, content: b.content, title: b.title || d.title }); return { new_doc_id: nid, old_doc_id: d.id }; }
      return { ...d };
    })();
    if (r.path === "/folders" && r.method === "GET") return (async () => ({ folders: [...folders.values()].map((f) => ({ ...f, document_count: (files.get(f.id)?.size ?? 0) })) }))();
    if (r.path === "/folders" && r.method === "POST") return (async () => { const id = `repo-${seq++}`; const f = { id, name: b.name, kind: b.kind ?? "folder", repo: null }; folders.set(id, f); files.set(id, new Map()); return { folder: f }; })();
    const fm = /^\/folders\/([^/]+)\/repo\/(tree|file|diff|status|link|pull|push|jobs\/[^/]+)$/.exec(r.path);
    if (fm) return (async () => {
      const id = decodeURIComponent(fm[1]); const f = folders.get(id); if (!f) throw nf();
      const fs = files.get(id)!;
      switch (fm[2]) {
        case "tree": { const t = tree(id); return { folder_id: id, name: f.name, linked: !!f.repo, repo: f.repo, files: t, changed_count: t.filter((x) => x.changed).length }; }
        case "file": {
          if (r.method === "PUT") { const content = b.content_b64 ? Buffer.from(b.content_b64, "base64").toString("utf8") : b.content; const had = fs.get(b.path); fs.set(b.path, { content, base: had ? had.base : null }); return { path: b.path, doc_id: `${id}:${b.path}`, created: !had }; }
          const x = fs.get(r.query?.path ?? ""); if (!x) throw Object.assign(new Error("MIND dev: HTTP 404 File not found"), { status: 404, payload: { detail: "File not found" } });
          return { path: r.query!.path, content: x.content, changed: x.base !== x.content };
        }
        case "diff": return { linked: !!f.repo, files: [...fs.entries()].filter(([p, x]) => x.base !== x.content && (!r.query?.path || r.query.path === p)).map(([p, x]) => ({ path: p, status: x.base === null ? "added" : "modified", diff: diff(p, x.base ?? "", x.content) })) };
        case "link": f.repo = { owner: b.owner, name: b.name, branch: b.branch ?? "main", last_synced_sha: null }; return { folder: f };
        case "pull": return { job_id: "job-1", status: "queued" };
        case "push": { const ch = [...fs.values()].filter((x) => x.base !== x.content); for (const x of ch) x.base = x.content; return ch.length ? { committed: true, commit_sha: "f00dfacecafe", files_pushed: ch.length, html_url: `https://github.com/${f.repo?.owner}/${f.repo?.name}/commit/f00dfacecafe` } : { committed: false, reason: "no changes" }; }
        default: return { job_id: "job-1", status: "completed", result: { files_pulled: 0, files_unchanged: fs.size, files_skipped: 0 } };
      }
    })();
    return undefined;
  };
}
