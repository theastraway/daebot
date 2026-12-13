// Workspace Code / Apps / Workflows helpers (Dec 13 2026): one row per app with no duplicates, repo sync words, template "needs".
import { test } from "node:test";
import assert from "node:assert/strict";
const mw: any = await import(new URL("../../web/mindwork.js", import.meta.url).href);
const wf: any = await import(new URL("../../web/workflows.js", import.meta.url).href);

const providers = [
  { provider: "google", name: "Google", connected: true, configured: true, needsReconnect: false, account: "a@x.com", caps: ["mail", "calendar"], accounts: [] },
  { provider: "github", name: "GitHub", connected: true, configured: true, needsReconnect: false, multi: true, accounts: [{ id: "github", label: "octo" }], caps: ["files"] },
  { provider: "microsoft", name: "Microsoft 365", connected: false, configured: true, caps: ["mail", "calendar"] },
  { provider: "zoom", name: "Zoom", connected: false, configured: false, caps: [] },
];
const servers = [
  { id: "s1", name: "github", integration: "github", status: "ok", tools: [{ name: "a", readOnly: true }, { name: "b", readOnly: false }] },
  { id: "s2", name: "render", status: "ok", enabled: true, tools: [{ name: "x", readOnly: true }], addedAt: 1 },
];

test("appRows: a connector that is a MIND app joins its row; App Store connectors get their own", () => {
  const rows = mw.appRows(providers, servers);
  assert.deepEqual(rows.map((r: any) => r.key), ["mind:google", "mind:github", "mind:microsoft", "mind:zoom", "mcp:s2"]);
  const gh = rows.find((r: any) => r.provider === "github");
  assert.equal(gh.tools.length, 2);
  assert.deepEqual(gh.accounts, ["octo"]);
  assert.deepEqual(rows[0].accounts, ["a@x.com"]);
  assert.match(mw.appActions(gh).join("; "), /pull requests; use 2 tools \(1 read-only/);
  assert.match(mw.tryPrompt(rows[0]), /unread email.*Do not send anything/);
  assert.match(mw.tryPrompt(rows[4]), /Read only/);
});

test("syncState: changes to push, commits to pull, up to date", () => {
  const log = { commits: [{ sha: "c", message: "new", synced: false, date: "2026-12-13" }, { sha: "b", message: "old", synced: true }, { sha: "a", synced: true }] };
  assert.deepEqual([mw.syncState(log, 2).ahead, mw.syncState(log, 2).behind], [2, 1]);
  assert.equal(mw.syncState(log, 2).words, "2 changes to push · 1 new commit on GitHub to pull");
  assert.equal(mw.syncState({ commits: [{ sha: "a", synced: true }] }, 0).words, "up to date with GitHub");
  assert.equal(mw.syncState({ commits: [] }, 0).words, "");
});

test("needStatus: email needs a connected mailbox (and offers the ones to connect); an unknown list claims nothing is missing", () => {
  const ok = wf.needStatus("email", providers);
  assert.equal(ok.ok, true); assert.match(ok.detail, /Google \(a@x\.com\)/);
  const none = wf.needStatus("email", [{ provider: "microsoft", name: "Microsoft 365", connected: false, configured: true, caps: ["mail"] }]);
  assert.equal(none.ok, false); assert.deepEqual(none.connect.map((p: any) => p.provider), ["microsoft"]);
  assert.equal(wf.needStatus("email", null).ok, true);
  assert.equal(wf.needStatus("crm", []).ok, true);
});

test("failing(): failed real runs, newest first; test runs never raise the banner", () => {
  const list = [
    { name: "a", lastRun: { status: "error", at: 1 } },
    { name: "b", lastRun: { status: "timeout", at: 3 } },
    { name: "c", lastRun: { status: "error", at: 5, test: true } },
    { name: "d", lastRun: { status: "ok", at: 9 } },
  ];
  assert.deepEqual(wf.failing(list).map((w: any) => w.name), ["b", "a"]);
  assert.equal(wf.statusWord({ status: "ok", dryRun: true }), "Test run passed");
  assert.equal(wf.triggerWords({ type: "schedule", cron: "0 9 * * *" }, "every day at 9:00 AM New York"), "Runs every day at 9:00 AM New York");
});
