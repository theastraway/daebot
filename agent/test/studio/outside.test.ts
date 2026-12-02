import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { OutsideDesks, OutsideError, cleanBeat, cleanLink, outsideView, OUTSIDE_STALE_MS, OUTSIDE_TTL_MS, MAX_OUTSIDE } from "../../src/studio/outside.ts";
import { startGateway } from "../../src/gateway/index.ts";
import { fakeRuntime, http, auth } from "../gateway/helpers.ts";
import type { Runtime } from "../../src/types.ts";
import type { LayoutEdit } from "../../src/studio/layout.ts";
import { LayoutEditError } from "../../src/studio/layout.ts";

test("beat: checked and clipped; a link keeps origin and path only; bad fields are refused in one line", () => {
  assert.deepEqual(cleanBeat({ name: "  Claude   Code ", kind: "Claude-Code", status: "working", task: "Refactor\nbilling", url: "https://github.com/acme/app/pull/88?token=SECRET#frag" }),
    { id: "claude-code-claude-code", name: "Claude Code", kind: "claude-code", status: "working", task: "Refactor billing", url: "https://github.com/acme/app/pull/88" });
  assert.equal(cleanBeat({ name: "x" }).status, "working", "a beat with no status means it is working");
  assert.equal(cleanBeat({ name: "Nightly", id: "My Job!" }).id, "my-job");
  assert.throws(() => cleanBeat({}), OutsideError);
  assert.throws(() => cleanBeat({ name: "x", status: "dancing" }), /status must be/);
  assert.throws(() => cleanBeat({ name: "x", kind: "<script>" }), /kind/);
  assert.throws(() => cleanBeat({ name: "x", url: "http://plain.example" }), /https/);
  assert.equal(cleanLink("https://u:p@x.io/a"), undefined, "credentials in a link are refused");
  assert.equal(cleanLink("javascript:alert(1)"), undefined);
});

test("desks: refresh in place, go grey after five quiet minutes, leave after a day; per owner; bounded", () => {
  let now = 1_000_000;
  const book = new OutsideDesks({ now: () => now });
  book.beat("ann", { name: "Claude Code", kind: "claude-code", task: "A" });
  now += 60_000;
  const again = book.beat("ann", { name: "Claude Code", kind: "claude-code", task: "B", status: "blocked" });
  assert.equal(again.since, 1_000_000, "a refresh keeps when it arrived");
  assert.equal(book.list("ann").length, 1);
  assert.equal(book.list("ann")[0].task, "B");
  assert.deepEqual(book.list("bob"), [], "another owner never sees it");
  now += OUTSIDE_STALE_MS + 1;
  assert.equal(book.list("ann")[0].stale, true);
  now += OUTSIDE_TTL_MS;
  assert.deepEqual(book.list("ann"), []);
  for (let i = 0; i < MAX_OUTSIDE; i++) book.beat("cap", { name: `a${i}` });
  assert.throws(() => book.beat("cap", { name: "one too many" }), /at most/);
  assert.equal(book.remove("cap", "agent-a0"), true);
  assert.equal(book.remove("cap", "agent-a0"), false);
});

test("the Outside agents island takes the first free slot of the layout, never the Manager office's", () => {
  const desk = { id: "x", name: "X", kind: "agent", status: "working" as const, at: 1, since: 1, stale: false };
  assert.equal(outsideView([], [0, 1]), undefined);
  const v = outsideView([desk], [0, 1, 2]);
  assert.equal(v?.slot, 3);
  assert.deepEqual([v?.u, v?.v], [1, 1]);
  assert.equal(outsideView([desk], Array.from({ length: 24 }, (_, i) => i)), undefined, "a full floor has no room for it");
});

test("gateway: beat with the owner's token, GET /studio carries the desk, DELETE removes it; layout edits and the audit page go through", async () => {
  const dir = mkdtempSync(join(tmpdir(), "studio-gw-"));
  mkdirSync(join(dir, "web"));
  writeFileSync(join(dir, "web", "index.html"), "<!doctype html><title>t</title>");
  const edits: LayoutEdit[] = [];
  const base = fakeRuntime();
  const runtime: Runtime = {
    ...base, openSession: base.openSession, listSessions: () => [],
    studio: async () => ({ departments: [{ slug: "manager-office", slot: 0 }, { slug: "eng", slot: 1 }] } as never),
    studioAudit: (q) => ({ rows: [{ id: "r1", at: 1, bot: q.bot ?? "main", session: "s", tool: "t", cls: "outward", action: "Send an email", outcome: "allowed" }], counts: { all: 1, allowed: 1, approved: 0, blocked: 0, asked: 0 }, bots: ["main"] }),
    studioEdit: async (e) => { if (e.op === "rename" && e.name === "") throw new LayoutEditError("the new name is empty"); edits.push(e); return { islands: 2, updatedAt: 5 }; },
  };
  const gw = await startGateway({ runtime, port: 0, host: "127.0.0.1", staticDir: join(dir, "web"), tokenPath: join(dir, "tok") });
  const A = auth(gw.token);
  try {
    assert.equal((await http(gw.url, "POST", "/studio/agents/beat", { body: { name: "Claude Code" } })).status, 401, "no token, no desk");
    assert.equal((await http(gw.url, "POST", "/studio/agents/beat", { headers: A, body: { name: "" } })).status, 400);
    const b = await http(gw.url, "POST", "/studio/agents/beat", { headers: A, body: { name: "Claude Code", kind: "claude-code", task: "Refactor", url: "https://x.io/pr/1?t=SECRET" } });
    assert.equal(b.status, 200);
    assert.ok(!b.body.includes(gw.token) && !b.body.includes("SECRET"));
    const list = JSON.parse((await http(gw.url, "GET", "/studio/agents", { headers: A })).body);
    assert.equal(list.agents.length, 1);
    assert.deepEqual([list.auth, list.beat], ["token", "/studio/agents/beat"]);
    assert.ok(!JSON.stringify(list).includes(gw.token), "the view never carries the token");
    const view = JSON.parse((await http(gw.url, "GET", "/studio", { headers: A })).body);
    assert.equal(view.outside.agents[0].name, "Claude Code");
    assert.equal(view.outside.slot, 2, "the first slot the layout leaves free");
    assert.equal((await http(gw.url, "DELETE", "/studio/agents/claude-code-claude-code", { headers: A })).status, 200);
    assert.equal(JSON.parse((await http(gw.url, "GET", "/studio", { headers: A })).body).outside, undefined);
    // layout edits: only the hand ops, validated before they reach the builder
    assert.equal((await http(gw.url, "POST", "/studio/layout", { headers: A, body: { op: "rename", island: "eng", name: "Engineering" } })).status, 200);
    assert.equal((await http(gw.url, "POST", "/studio/layout", { headers: A, body: { op: "color", island: "eng", color: "teal" } })).status, 200);
    assert.equal((await http(gw.url, "POST", "/studio/layout", { headers: A, body: { op: "move", island: "eng", to: 3 } })).status, 200);
    assert.equal((await http(gw.url, "POST", "/studio/layout", { headers: A, body: { op: "move_bot", bot: "b-1", island: "eng" } })).status, 200);
    assert.equal((await http(gw.url, "POST", "/studio/layout", { headers: A, body: { op: "color", island: "eng", color: "#ff0000" } })).status, 400);
    assert.equal((await http(gw.url, "POST", "/studio/layout", { headers: A, body: { op: "remove", island: "eng" } })).status, 400, "remove is Dae's, not the editor's");
    const bad = await http(gw.url, "POST", "/studio/layout", { headers: A, body: { op: "rename", island: "eng", name: "" } });
    assert.equal(bad.status, 400);
    assert.match(JSON.parse(bad.body).error, /empty/);
    assert.deepEqual(edits.map((e) => e.op), ["rename", "color", "move", "move_bot"]);
    // the audit page: filters are passed through after a shape check
    const page = JSON.parse((await http(gw.url, "GET", "/studio/audit?bot=b-scout&outcome=blocked&limit=5", { headers: A })).body);
    assert.equal(page.rows[0].bot, "b-scout");
    assert.equal((await http(gw.url, "GET", "/studio/audit")).status, 401);
  } finally { await gw.close(); }
});
