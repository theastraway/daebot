// Autopilot v4: the weekly KPI-movement scorecard. The snapshot text is the real HookAndHalf one of Dec 2 2026 08:00.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCycle } from "../../src/autopilot/cycle.ts";
import type { CycleDeps } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import { buildScorecard, cellValue, mondayOf, parseSnapshot, scorecardDoc, snapStamp } from "../../src/autopilot/scorecard.ts";

const SNAP = (grade: string, decisions: string, commits: string) => `# KPI snapshot - HookAndHalf - 2026-12-02 08:00 America/New_York

## KPIs

| KPI | Value | Target | Status | Source |

|---|---|---|---|---|

| Public site up | 1 of 1 up (hookandhalf.com: HTTP 200, 235 ms) | all 1 up | on target | https://hookandhalf.com/ |

| Commits shipped, last 7 days | ${commits} | 1+ per week | behind (1 short) | GitHub via the company MIND (read-only) |

| Average quality grade, last 7 days | ${grade} | 8/10 or better | behind (0.1 points) | quality gate grades on the board |

| Owner decisions waiting | ${decisions} | 5 or fewer (the daily top 5) | behind (3 over) | approval queue on the board |

## Today's priority
Lift deliverable quality.`;

test("snapshot parsing: titles, cells and the KPI table", () => {
  assert.equal(snapStamp("KPI snapshot HookAndHalf 2026-12-02 08:00", "HookAndHalf"), "2026-12-02 08:00");
  assert.equal(snapStamp("KPI snapshot WickAndEdge 2026-12-02 08:00", "HookAndHalf"), undefined);
  assert.equal(snapStamp("KPI scorecard HookAndHalf week of 2026-11-30", "HookAndHalf"), undefined);
  assert.equal(cellValue("7.9/10 over 18 graded"), 7.9);
  assert.equal(cellValue("8 (was 6)"), 8);
  assert.equal(cellValue("nothing graded this week"), null);
  const rows = parseSnapshot(SNAP("7.9/10 over 18 graded", "8 (was 6)", "0 (theastraway/hook-and-half: 0)"));
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map((r) => r.value), [1, 0, 7.9, 8]);
  assert.equal(rows[3].display, "8", "the (was N) note of the snapshot is not part of the value");
  assert.equal(mondayOf("2026-12-02"), "2026-11-30");
  assert.equal(mondayOf("2026-12-07"), "2026-12-07");
});

test("week over week: up, down, flat with numbers; fewer owner decisions is better; first week is labeled baseline", () => {
  const old = { id: "s1", at: "2026-11-30 19:58", title: "", rows: parseSnapshot(SNAP("5.1/10 over 4 graded", "12", "3 (x)")) };
  const mid = { id: "s2", at: "2026-12-04 12:00", title: "", rows: parseSnapshot(SNAP("7/10 over 9 graded", "9", "1 (x)")) };
  const now = { id: "s3", at: "2026-12-07 08:00", title: "", rows: parseSnapshot(SNAP("8.4/10 over 20 graded", "5", "1 (x)")) };
  // a week of history: Dec 7 08:00 vs the newest snapshot at least 7 days older (Nov 30 19:58), not the mid-week one
  const sc = buildScorecard("HookAndHalf", "2026-12-07", [mid, now, old])!;
  assert.equal(sc.firstWeek, false);
  assert.equal(sc.base?.id, "s1");
  const by = new Map(sc.rows.map((r) => [r.label, r]));
  assert.deepEqual([by.get("Average quality grade, last 7 days")!.direction, by.get("Average quality grade, last 7 days")!.reading, by.get("Average quality grade, last 7 days")!.change], ["up", "better", "+3.3 (+65%)"]);
  assert.deepEqual([by.get("Owner decisions waiting")!.direction, by.get("Owner decisions waiting")!.reading], ["down", "better"]);
  assert.deepEqual([by.get("Commits shipped, last 7 days")!.direction, by.get("Commits shipped, last 7 days")!.reading], ["down", "worse"]);
  assert.equal(by.get("Public site up")!.direction, "flat");
  const doc = scorecardDoc(sc);
  assert.match(doc, /Week over week: 2026-11-30 19:58 \(snapshot s1\) to 2026-12-07 08:00 \(snapshot s3\)/);
  assert.match(doc, /\| Owner decisions waiting \| 12 \| 5 \| -7 \(-58%\) \| down \| better \|/);
  assert.match(doc, /Summary: 2 better, 1 worse, 1 flat/);
  // the first week: nothing is 7 days old, so the oldest snapshot is the baseline and the doc says so
  const first = buildScorecard("HookAndHalf", "2026-11-30", [old, mid])!;
  assert.equal(first.firstWeek, true);
  assert.equal(first.base?.id, "s1");
  assert.match(scorecardDoc(first), /\*\*First week, baseline\.\*\*/);
  assert.equal(buildScorecard("HookAndHalf", "2026-11-30", []), undefined);
});

test("scorecard mode: reads the company's snapshots, files one doc per week, a second run that week does nothing unless forced", async () => {
  const docs = new Map<string, { title: string; content: string; tags?: string[] }>();
  docs.set("s1", { title: "KPI snapshot Co 2026-11-30 19:58", content: SNAP("5.1/10 over 4 graded", "12", "3 (x)") });
  docs.set("s2", { title: "KPI snapshot Co 2026-12-07 08:00", content: SNAP("8.4/10 over 20 graded", "5", "1 (x)") });
  docs.set("x", { title: "KPI snapshot Other 2026-12-07 08:00", content: SNAP("1/10 over 1 graded", "50", "0") });
  let n = 0;
  const mind = async (tool: string, args: Record<string, any>): Promise<unknown> => {
    const a = String(args.action ?? "");
    if (tool === "workspaces") return { workspaces: [{ workspace_id: "ws_personal_Co" }] };
    if (tool === "projects") return a === "list" ? { projects: [{ project_id: "board", title: "Company Autopilot" }] } : { item_id: "board" };
    if (tool === "documents" && a === "list") return { documents: [...docs].map(([k, v]) => ({ id: k, title: v.title })) };
    if (tool === "documents" && a === "get") return { content: docs.get(String(args.doc_id))?.content ?? "" };
    if (tool === "remember") { const k = `doc${++n}`; docs.set(k, { title: String(args.title), content: String(args.content), tags: args.tags }); return { id: k }; }
    if (tool === "todos") return { todos: [] };
    throw new Error(`no route ${tool} ${a}`);
  };
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-v4s-")), "u_co");
  store.set({ projectId: "board" });
  const MON = Date.parse("2026-12-07T12:00:30Z"); // Monday 07:00 New York
  const deps: CycleDeps = { company: "Co", tz: "America/New_York", store, mind, bots: () => [{ id: "b", slug: "co-ceo", name: "CEO", purpose: "" }], now: () => MON, async turn() { return { ok: true, threadId: "t", finalText: "" }; } };
  const r = await runCycle(deps, "scorecard", new AbortController().signal);
  assert.equal(r.key, "scorecard:2026-12-07T07");
  const sc = [...docs.values()].find((d) => d.title === "KPI scorecard Co week of 2026-12-07")!;
  assert.ok(sc, r.summary);
  assert.deepEqual(sc.tags, ["autopilot", "kpi-scorecard"]);
  assert.match(sc.content, /Week over week/);
  assert.doesNotMatch(sc.content, /\| 50 \|/, "another company's snapshot is never read");
  assert.match(r.summary, /3 of 4 KPIs moved \(2 better, 1 worse\)/);
  assert.equal(store.data.scorecardWeek, "2026-12-07");
  const again = await runCycle({ ...deps, now: () => MON + 2 * 3_600_000 }, "scorecard", new AbortController().signal);
  assert.match(again.summary, /already filed/);
  assert.equal([...docs.values()].filter((d) => d.title.startsWith("KPI scorecard")).length, 1);
});
