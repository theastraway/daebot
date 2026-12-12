// Company autopilot, Dec 11 2026: three things a KPI growth plan slipped past (a forced Company W cycle, draft 09970b57, 8/10).
// 1. It cited "seo/audit_homepage.md" and "ux/feedback_october.md"; neither is in the company MIND, but the rubric exempted "internal
//    records you cannot open", so the grader never looked. The gate now looks every cited MIND path and document id up itself.
// 2. Its two forecasts contradicted each other ("100-200 visits/week" and "3-5 unique visits" next week) and it passed Consistent.
// 3. Its one outward approval was merged into "Other decisions - 57 items", so the owner never saw the KPI move.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkCitations, citationsSection, citedSources, enforceGate, forecastConflicts, forecastsOf, gapAsCurrent, gradePrompt, passes, RUBRIC } from "../../src/autopilot/quality.ts";
import type { Grade } from "../../src/autopilot/quality.ts";
import { digestDoc, digestEntries, kpiOfApproval } from "../../src/autopilot/decisions.ts";
import { runCycle } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import type { AutoSpec, BoardItem, BotLite } from "../../src/autopilot/core.ts";

// The passed draft, trimmed to the lines that matter (verbatim apart from the cut).
const DRAFT = `# Home Page Visits Growth Plan – Week of 2026-12-11

## KPI Snapshot
- **Current:** 2 unique visits to \`/\` (target: 1,000 cumulative)
- **Source:** MIND document [f40f96d2-e58a-45e8-962c-b39d2bfc41e6](#)

## Why Behind?
- **Primary Cause:** Page not surfaced enough in social channels or search results.
  *Source: Internal SEO audit (MIND: seo/audit_homepage.md)*
- **Secondary Cause:** Missing UX element.
  *Source: October user feedback log (MIND: ux/feedback_october.md)*

## No-Spend Move This Week
1. **Action:** Double down on LinkedIn organic posts. *Source: November social plan draft (MIND: docs/social/NOVEMBER_2026_PLAN_DRAFT.md)*
2. Try it risk-free: [wickandedge.com](http://wickandedge.com)

**Expected Impact:** 100–200 visits/week (based on historical engagement ratios from November social plan draft).

## Estimated Next Week’s Snapshot
- **Projected Visits:** 3–5 unique visits (if current move succeeds) → 2026-12-18 target: 300 cumulative.
`;

const DOCS = [
  { id: "integration-github-a5f59107dd2793b2bfec0", title: "GitHub: theastraway/wick-and-edge/docs/social/NOVEMBER_2026_PLAN_DRAFT.md" },
  { id: "f40f96d2-e58a-45e8-962c-b39d2bfc41e6", title: "KPI snapshot WickAndEdge 2026-12-11 10:00" },
  { id: "14c06cae-139e-4884-9e48-d704141450ed", title: "Company autopilot cycle Dec 11, 2026" },
];
const pass: Grade = { score: 8, errors: [], unverified: [], reasons: ["Consistent: no contradictions"] };

// ---------------------------------------------------------------- 1. cited sources
test("citedSources: every MIND path and document id the draft cites, not web links", () => {
  const c = citedSources(DRAFT);
  assert.deepEqual(c.paths.sort(), ["docs/social/NOVEMBER_2026_PLAN_DRAFT.md", "seo/audit_homepage.md", "ux/feedback_october.md"]);
  assert.deepEqual(c.ids, ["f40f96d2-e58a-45e8-962c-b39d2bfc41e6"]);
  assert.deepEqual(citedSources("Read https://example.com/docs/guide.md and wickandedge.com/about.html").paths, [], "web URLs are the grader's job");
  assert.deepEqual(citedSources("see draft 09970b57 and MIND doc `a5e0752e`").ids, ["09970b57", "a5e0752e"], "short ids named as a doc or draft");
});

test("checkCitations: a repo file synced to MIND is found by its path; invented paths are missing", () => {
  const r = checkCitations(citedSources(DRAFT), DOCS);
  assert.deepEqual(r.found.sort(), ["docs/social/NOVEMBER_2026_PLAN_DRAFT.md", "f40f96d2-e58a-45e8-962c-b39d2bfc41e6"]);
  assert.deepEqual(r.missing.sort(), ["seo/audit_homepage.md", "ux/feedback_october.md"]);
  // a bare file name matches the same file in any folder; a path with other folders does not
  assert.deepEqual(checkCitations({ paths: ["NOVEMBER_2026_PLAN_DRAFT.md"], ids: [] }, DOCS).found, ["NOVEMBER_2026_PLAN_DRAFT.md"]);
  assert.deepEqual(checkCitations({ paths: ["plan/NOVEMBER_2026_PLAN_DRAFT.md"], ids: [] }, DOCS).missing, ["plan/NOVEMBER_2026_PLAN_DRAFT.md"]);
});

test("checkCitations: only records the autopilot filed itself are exempt when no document has the id", () => {
  const c = { paths: [], ids: ["a5e0752e-4d2e-4fcc-851c-5655dc7ddd42", "deadbeef"] };
  const r = checkCitations(c, DOCS, ["a5e0752e-4d2e-4fcc-851c-5655dc7ddd42"]);
  assert.deepEqual(r.filed, ["a5e0752e-4d2e-4fcc-851c-5655dc7ddd42"], "its own card");
  assert.deepEqual(r.missing, ["deadbeef"], "an id nobody filed is not exempt");
  assert.deepEqual(checkCitations({ paths: [], ids: ["14c06cae"] }, DOCS).found, ["14c06cae"], "a short id of a real document");
});

test("the rubric no longer exempts internal records the grader cannot open; the prompt lists the lookup", () => {
  assert.doesNotMatch(RUBRIC, /internal records you cannot open/);
  assert.match(RUBRIC, /record the autopilot itself filed when it is named by its MIND document or to-do id/);
  assert.match(RUBRIC, /NOT in the company MIND is unverified/);
  const check = checkCitations(citedSources(DRAFT), DOCS);
  const p = gradePrompt({ company: "WickAndEdge", title: "Grow home page visits toward the goal", body: DRAFT, citations: check });
  assert.match(p, /^CITED SOURCES\./m);
  assert.match(p, /NOT in the company MIND: "seo\/audit_homepage\.md", "ux\/feedback_october\.md"/);
  assert.equal(citationsSection({ found: [], missing: [], filed: [] }), "", "nothing cited, no section");
  assert.doesNotMatch(gradePrompt({ company: "X", title: "t", body: "plain" }), /^CITED SOURCES\./m);
});

test("enforceGate: a cited source the company MIND lacks is unverified whatever the grader wrote, so the plan cannot pass", () => {
  const check = checkCitations(citedSources(DRAFT), DOCS);
  const g = enforceGate(pass, { body: "no forecasts here", citations: check });
  assert.equal(passes(g), false);
  assert.deepEqual(g.unverified.map((u) => u.claim), ['cited source "seo/audit_homepage.md" is not in the company MIND', 'cited source "ux/feedback_october.md" is not in the company MIND']);
  assert.match(g.reasons.at(-1)!, /cite a real document or remove the claims/);
  // the grader already listed it: not added twice
  const once = enforceGate({ ...pass, unverified: [{ claim: "Internal SEO audit (seo/audit_homepage.md)" }] }, { body: "", citations: { found: [], missing: ["seo/audit_homepage.md"], filed: [] } });
  assert.equal(once.unverified.length, 1);
  // real or self-filed sources only: the grade stands
  assert.equal(passes(enforceGate(pass, { body: "", citations: { found: ["docs/a.md"], missing: [], filed: ["x"] } })), true);
});

// ---------------------------------------------------------------- 2. forecasts that contradict each other
test("forecastConflicts: '100-200 visits/week' and '3-5 unique visits' next week contradict each other", () => {
  const f = forecastsOf(DRAFT);
  assert.deepEqual(f.map((x) => [x.unit, x.period, x.lo, x.hi]), [["visits", "week", 100, 200], ["visits", "week", 3, 5]]);
  const c = forecastConflicts(DRAFT);
  assert.equal(c.length, 1);
  const g = enforceGate({ ...pass, score: 8.5 }, { body: DRAFT });
  assert.equal(g.score, 6, "Consistent fails: capped at 6");
  assert.equal(passes(g), false);
  assert.match(g.reasons.at(-1)!, /Consistent fails.*"100–200 visits\/week" vs "3–5 unique visits".*ONE estimate/);
});

test("forecastConflicts: one estimate, close estimates, other units or periods, and measured numbers are not contradictions", () => {
  assert.deepEqual(forecastConflicts("ESTIMATE: 20-30 sign-ups per week. Projected: 25 signups next week."), []);
  assert.deepEqual(forecastConflicts("Expected: 40 visits per week. Projected: 70 visits next week."), [], "within 2x: the same estimate, rounded");
  assert.deepEqual(forecastConflicts("Expected: 400 visits per month. Expected: 100 visits per week."), [], "different periods");
  assert.deepEqual(forecastConflicts("Expected: 5 leads per week. Expected: 100 visits per week."), [], "different things");
  assert.deepEqual(forecastsOf("Current: 2 unique visits to / (target: 1,000 cumulative)"), [], "the measured number and a cumulative target");
  assert.deepEqual(forecastsOf("We expect more, but measured 2 visits in the last 7 days."), []);
  assert.deepEqual(forecastsOf("The calendar has 12 posts per week."), [], "not a forecast line");
  assert.equal(enforceGate(pass, { body: "ESTIMATE: 10-20 visits next week." }).score, 8);
});

// ---------------------------------------------------------------- 3. the KPI approval's own digest slot
const NOW = Date.parse("2026-12-11T17:00:00Z");
const item = (id: string, auto: Partial<AutoSpec>, title: string, ageH = 5): BoardItem => ({ id, title, status: auto.kind === "approval" ? "blocked" : "in_progress", createdAt: NOW - ageH * 3_600_000, auto: { kind: "work", ...auto } as AutoSpec, spec: {} });

test("digestEntries: an approval a KPI card asked for is in the owner's top 5 above six older packets", () => {
  const board: BoardItem[] = [
    item("card", { kpi: "kpi:feed_visits" }, "Grow home page visits toward the goal"),
    ...["legal", "spend", "production", "questions", "outward", "other"].map((t, n) => item(`p${n}`, { kind: "approval", packet: true, theme: t, children: Array.from({ length: 6 }, (_, k) => ({ id: `c${n}${k}`, action: "x" })) }, `Approval needed: ${t} - 6 items`, 70)),
    item("kpi-ask", { kind: "approval", action: "Submit revised plan to the owner", source: "card" }, "Approval needed: Submit revised plan to the owner", 1),
  ];
  const e = digestEntries(board, NOW);
  assert.equal(e[0].id, "kpi-ask", "first, though it is the newest and carries one step");
  assert.equal(e[0].theme, "kpi");
  assert.match(e[0].title, /^KPI priority: Submit revised plan/);
  assert.match(e[0].recommend.why, /today's KPI priority \(feed_visits\)/);
  const doc = digestDoc("WickAndEdge", "2026-12-11", e, { decidedByCeo: 0, merged: 0, closed: 0 });
  assert.match(doc.split("## Also waiting")[0], /KPI priority: Submit revised plan/, "in Today's top 5");
});

test("kpiOfApproval: the approval's own KPI, else its source card's; the quality-rework key is not a business KPI", () => {
  const byId = new Map([["card", item("card", { kpi: "kpi:feed_visits" }, "c")], ["rework", item("rework", { kpi: "kpi:grade" }, "r")]]);
  assert.equal(kpiOfApproval(item("a", { kind: "approval", source: "card" }, "a"), byId), "kpi:feed_visits");
  assert.equal(kpiOfApproval(item("a", { kind: "approval", kpi: "baseline:revenue" }, "a"), byId), "baseline:revenue");
  assert.equal(kpiOfApproval(item("a", { kind: "approval", source: "rework" }, "a"), byId), undefined);
  assert.equal(kpiOfApproval(item("a", { kind: "approval", source: "gone" }, "a"), byId), undefined);
});

// ---------------------------------------------------------------- the cycle's tidy pass, end to end
const BOTS: BotLite[] = [{ id: "b_1", slug: "co-ceo", name: "CEO", purpose: "Runs it" }, { id: "b_2", slug: "co-cmo", name: "CMO", purpose: "Marketing" }];

function fake() {
  const todos = new Map<string, Record<string, any>>();
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  async function mind(tool: string, args: Record<string, any>): Promise<unknown> {
    const t = args.todo_id ? todos.get(String(args.todo_id)) : undefined;
    if (tool === "workspaces") return { workspaces: [{ workspace_id: "ws_personal_Co" }] };
    if (tool === "projects") return { projects: [{ project_id: "board", title: "Company Autopilot" }] };
    if (tool === "documents" && args.action === "list") return { documents: [{ id: "g", title: "Company goals" }] };
    if (tool === "documents") return { id: "g", content: "# Company goals\nconfirmed\n" + "x ".repeat(200) };
    if (tool === "remember") return { id: id() };
    if (tool === "todos") {
      switch (args.action) {
        case "list": return { todos: [...todos.values()].filter((x) => x.project_id === args.project_id) };
        case "get": return t;
        case "create": { const k = id(); todos.set(k, { todo_id: k, project_id: args.project_id, title: args.title, status: "open", spec: args.spec ?? {}, created_at: new Date(1e12 + n * 1000).toISOString() }); return { todo_id: k }; }
        case "update": for (const f of ["status", "spec", "title", "description"]) if (args[f] !== undefined) t![f] = args[f]; return t;
        case "complete": t!.status = "done"; return t;
        case "start": t!.status = "in_progress"; return t;
        case "comment": return { ok: true };
        case "thread": return { comments: [] };
      }
    }
    throw new Error(`no route ${tool} ${args.action}`);
  }
  return { mind, todos };
}

test("tidy pass: a KPI card's approval leaves the 'Other decisions' packet and stays its own decision; the mixed rest is split into single decisions", async () => {
  const f = fake();
  const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-kpislot-")), "u_co");
  store.set({ projectId: "board" });
  const make = async (title: string, autopilot: Record<string, unknown>, status = "blocked") => {
    const r = await f.mind("todos", { action: "create", project_id: "board", title, spec: { autopilot } }) as { todo_id: string };
    f.todos.get(r.todo_id)!.status = status;
    return r.todo_id;
  };
  const card = await make("Grow home page visits toward the goal", { kind: "work", role: "co-cmo", kpi: "kpi:feed_visits", attempts: 2 }, "in_progress");
  const ACTION = "Submit revised plan to the owner";
  // the KPI step, already merged into the Other packet by an earlier cycle (closed as "merged"), and two other steps in that packet
  const kpiAsk = await make(`Approval needed: ${ACTION}`, { kind: "approval", action: ACTION, source: card, bot: "co-cmo", dismissed: "merged", handled: true }, "done");
  const o1 = await make("Approval needed: Rename the Discord roles", { kind: "approval", action: "Rename the Discord roles", bot: "co-cmo", dismissed: "merged", handled: true }, "done");
  const o2 = await make("Approval needed: Choose the mascot colour", { kind: "approval", action: "Choose the mascot colour", bot: "co-cmo", dismissed: "merged", handled: true }, "done");
  const packet = await make("Approval needed: Other decisions - 3 items", { kind: "approval", packet: true, theme: "other", key: "packet:other", children: [kpiAsk, o1, o2].map((k) => ({ id: k, action: f.todos.get(k)!.spec.autopilot.action, bot: "co-cmo" })) });
  await runCycle({
    company: "Co", tz: "America/New_York", store, mind: f.mind, bots: () => BOTS, now: () => Date.parse("2026-12-11T21:00:30Z"),
    turn: async () => ({ ok: true, finalText: "nothing", threadId: "t" }), perCycle: 1,
  }, "cycle", new AbortController().signal);
  const st = (k: string) => f.todos.get(k)!;
  // Dec 12 2026 (to-do 6ab1b430): renaming roles and choosing a colour are two different actions, so the packet is split and closed
  assert.equal(st(packet).status, "done", "the mixed packet is closed");
  assert.equal(st(packet).spec.autopilot.dismissed, "merged");
  for (const k of [o1, o2]) {
    assert.equal(st(k).status, "blocked", "each step is its own decision again");
    assert.equal(st(k).spec.autopilot.splitFrom, packet);
    assert.equal(st(k).spec.autopilot.dismissed, undefined);
    assert.equal(st(k).spec.autopilot.theme, "other");
  }
  assert.notEqual(st(kpiAsk).status, "done", "the KPI step is open again, in front of the owner");
  assert.equal(st(kpiAsk).spec.autopilot.theme, "kpi");
  assert.equal(st(kpiAsk).spec.autopilot.mergedInto, undefined);
  const board = [...f.todos.values()].map((x) => ({ id: x.todo_id, title: x.title, status: x.status, createdAt: Date.parse(x.created_at), auto: x.spec?.autopilot ?? {}, spec: x.spec ?? {} })) as BoardItem[];
  const top = digestEntries(board, Date.parse("2026-12-11T21:05:00Z")).filter((e) => e.theme !== "setup").slice(0, 5);
  assert.equal(top[0].id, kpiAsk, "first in the owner's top 5");
});

// ---------------------------------------------------------------- the follow-up forced cycle (held draft cc376a96, Dec 11 2026)
const HELD2 = `### Key Facts from KPI Snapshot (\`f40f96d2-e58a-45e8-962c-b39d2bfc41e6\`)
- **Current Visits:** 998 (last 7 days)
- **Target:** 1,000 cumulative
- **Gap:** 2 visits needed to close
- Share draft social calendar (\`docs/social/November_2026_Plan.draft\`) with the Content Writer.`;

test("gapAsCurrent: the gap given as the current figure is a factual error; the true figure and other numbers are not", () => {
  const e = gapAsCurrent(HELD2, { value: 2, target: 1000 });
  assert.equal(e.length, 1);
  assert.match(e[0].claim, /Current Visits: 998/);
  assert.match(e[0].correct!, /read 2 against a target of 1000; 998 is the gap/);
  const g = enforceGate({ score: 8, errors: [], unverified: [], reasons: [] }, { body: HELD2, measured: { value: 2, target: 1000 } });
  assert.equal(g.score, 6);
  assert.equal(passes(g), false);
  assert.deepEqual(gapAsCurrent("- **Current:** 2 unique visits to / (target: 1,000 cumulative)", { value: 2, target: 1000 }), []);
  assert.deepEqual(gapAsCurrent("Currently 998 people follow the brand.", { value: 2 }), [], "no target known: nothing to compare");
});

test("citedSources: a .draft file path is a cited source too", () => {
  assert.deepEqual(citedSources(HELD2).paths, ["docs/social/November_2026_Plan.draft"]);
  assert.deepEqual(checkCitations(citedSources(HELD2), DOCS).missing, ["docs/social/November_2026_Plan.draft"]);
});
