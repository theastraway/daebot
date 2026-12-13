// Code tab (Dec 13 2026): the GitHub repos of the user's connected GitHub, and one-step import into a new linked MIND repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mindWork } from "../../src/mind/workspace.ts";

test("githubRepos: owner/name, private, default branch; not connected is a plain answer, not an error", async () => {
  const calls: any[] = [];
  const w = mindWork((async (r: any) => {
    calls.push(r);
    return { provider: "github", kind: "files", total: 219, resources: [{ id: "octo/app", name: "octo/app", type: "repo", private: true, default_branch: "main" }, { id: "octo/site", private: false, default_branch: "gh-pages" }, { id: "junk" }] };
  }) as any);
  const r = await w.githubRepos("ap", 50);
  assert.equal(calls[0].path, "/integrations/github/resources");
  assert.deepEqual(calls[0].query, { kind: "files", q: "ap", limit: "50" });
  assert.equal(r.connected, true); assert.equal(r.total, 219);
  assert.deepEqual(r.repos.map((x) => [x.full, x.private, x.branch]), [["octo/app", true, "main"], ["octo/site", false, "gh-pages"]]);
  const off = mindWork((async () => { throw Object.assign(new Error("MIND: HTTP 409 GitHub is not connected - connect it under Integrations first."), { status: 409 }); }) as any);
  assert.deepEqual(await off.githubRepos(), { connected: false, total: 0, repos: [] });
  const down = mindWork((async () => { throw Object.assign(new Error("MIND: HTTP 500 boom"), { status: 500 }); }) as any);
  await assert.rejects(down.githubRepos());
});

test("importGithub: makes a repo folder, links it to the branch, pulls, in that order", async () => {
  const seen: string[] = [];
  const w = mindWork((async (r: any) => {
    seen.push(`${r.method} ${r.path}`);
    if (r.method === "POST" && r.path === "/folders") return { folder: { id: "f1", name: r.body.name, kind: "repo" } };
    if (r.path === "/folders/f1/repo/link") { assert.deepEqual(r.body, { owner: "octo", name: "app", branch: "dev" }); return { ok: true }; }
    if (r.path === "/folders/f1/repo/pull") return { job_id: "j1" };
    if (r.path === "/folders/f1/repo/jobs/j1") return { status: "completed", result: { files_pulled: 3 } };
    throw new Error(`unexpected ${r.path}`);
  }) as any);
  const out = await w.importGithub({ owner: "octo", name: "app", branch: "dev" });
  assert.deepEqual(seen, ["POST /folders", "POST /folders/f1/repo/link", "POST /folders/f1/repo/pull", "GET /folders/f1/repo/jobs/j1"]);
  assert.equal(out.repo.id, "f1"); assert.equal(out.repo.linked, true); assert.equal(out.pull.result.files_pulled, 3);
});
