// Autopilot v3: the quality gate (grade before ship, one send-back, held never shipped) and the decision load (CEO decides in policy,
// one decision per theme, the daily top-5 digest). The examples are real queue items from the Nov 30 2026 boards.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCycle } from "../../src/autopilot/cycle.ts";
import type { CycleDeps, TurnOut } from "../../src/autopilot/cycle.ts";
import { AutopilotStore } from "../../src/autopilot/store.ts";
import type { BotLite } from "../../src/autopilot/core.ts";
import { classifyApproval, setupTopic, RULES } from "../../src/autopilot/core.ts";
import { parseGrade, passes, gradeNote, gradePrompt } from "../../src/autopilot/quality.ts";
import { triage, namedDate, partialApproval, digestDoc, parsePicks } from "../../src/autopilot/decisions.ts";

const BOTS: BotLite[] = [
  { id: "b_1", slug: "co-ceo", name: "CEO", purpose: "Runs the company" },
  { id: "b_2", slug: "co-cfo", name: "CFO", purpose: "Finance and pricing" },
  { id: "b_3", slug: "co-social", name: "Social", purpose: "Social posts" },
];
const NOW = Date.parse("2026-11-30T21:00:30Z"); // 16:00 New York

function fake() {
  const todos = new Map<string, Record<string, any>>();
  const comments = new Map<string, string[]>();
  const docs = new Map<string, { title: string; content: string; tags: string[] }>();
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  async function mind(tool: string, args: Record<string, any>): Promise<unknown> {
    const a = String(args.action ?? "");
    if (tool === "workspaces") return { workspaces: [{ workspace_id: "ws_personal_Co" }] };
    if (tool === "projects") return a === "list" ? { projects: [{ project_id: "board", title: "Company Autopilot" }] } : { item_id: "board" };
    if (tool === "documents" && a === "list") return { documents: [...docs].map(([k, v]) => ({ id: k, title: v.title })) };
    if (tool === "documents" && a === "get") { const d = docs.get(String(args.doc_id)); if (!d) throw new Error("404"); return { content: d.content }; }
    if (tool === "remember") { const k = id(); if (args.type === "document") docs.set(k, { title: String(args.title), content: String(args.content), tags: args.tags ?? [] }); return { id: k }; }
    if (tool === "todos") {
      const t = args.todo_id ? todos.get(String(args.todo_id)) : undefined;
      switch (a) {
        case "list": return { todos: [...todos.values()].filter((x) => x.project_id === args.project_id) };
        case "create": { const k = id(); todos.set(k, { todo_id: k, project_id: args.project_id, title: args.title, description: args.description, priority: args.priority, status: "open", spec: args.spec ?? {}, created_at: new Date(NOW - 3_600_000 + n).toISOString(), updated_at: new Date(NOW).toISOString() }); return { todo_id: k }; }
        case "update": for (const f of ["status", "spec", "notes", "title", "description"]) if (args[f] !== undefined) t![f] = args[f]; return t;
        case "start": t!.status = "in_progress"; return t;
        case "complete": t!.status = "done"; return t;
        case "comment": comments.set(String(args.todo_id), [...(comments.get(String(args.todo_id)) ?? []), String(args.body)]); return { ok: true };
        case "thread": return { comments: (comments.get(String(args.todo_id)) ?? []).map((body) => ({ body })) };
      }
    }
    throw new Error(`no route ${tool} ${a}`);
  }
  return { mind, todos, comments, docs };
}

const GOALS = "# Company goals\nStatus: PROPOSED by the CEO bot.\n## Mission\nSell.\n" + "detail ".repeat(60);
const DELIV = (tag: string) => "```markdown\n# Price sheet\n" + `Line ${tag}. `.repeat(40) + "\n```\n```autopilot\nRESULT: done\nSUMMARY: price sheet\n```";

function rig(store: AutopilotStore, f: ReturnType<typeof fake>, turn: (botId: string, thread: string, text: string, signal: AbortSignal) => TurnOut | Promise<TurnOut>) {
  const turns: { botId: string; thread: string; text: string }[] = [];
  const deps: CycleDeps = {
    company: "Co", tz: "America/New_York", store, mind: f.mind, bots: () => BOTS, now: () => NOW, gate: true, perCycle: 1,
    async turn(botId, thread, text, signal) { turns.push({ botId, thread, text }); return turn(botId, thread, text, signal); },
  };
  return { deps, turns };
}

function seedGoals(f: ReturnType<typeof fake>, store: AutopilotStore) {
  f.docs.set("goals", { title: "Company goals", content: GOALS, tags: [] });
  store.set({ projectId: "board", goalsDocId: "goals" });
}

// ------------------------------------------------------------------------------------------------ pure parts
test("parseGrade reads the fenced verdict, and a factual error caps the score at 6 whatever the grader wrote", () => {
  const g = parseGrade('ok\n```grade\n{"score": 9, "errors": [{"claim": "Postgres basic-256mb is $7", "correct": "$6", "source": "https://render.com/pricing"}], "unverified": [], "reasons": ["one wrong price"]}\n```')!;
  assert.equal(g.score, 6);
  assert.equal(passes(g), false);
  assert.match(gradeNote(g), /Factual error: "Postgres basic-256mb is \$7" -> \$6 \(https:\/\/render.com\/pricing\)/);
  const ok = parseGrade('```grade\n{"score": 8.4, "errors": [], "unverified": [], "reasons": []}\n```')!;
  assert.equal(passes(ok), true);
  assert.equal(passes({ ...ok, unverified: [{ claim: "Delaware tax is $400" }] }), false, "an unverified claim never ships");
  assert.equal(parseGrade("I think it is fine"), undefined);
  assert.equal(parseGrade('```grade\n{"error": "no deliverable", "score": null}\n```'), undefined, "a null score is no verdict, never 0/10");
  assert.match(parseGrade('```grade\n{"score": 0}\n```')!.reasons[0], /without giving reasons/);
});

test("triage: the CEO decides internal working documents; meta asks, passed post slots and routine splits close; the rest goes by theme", () => {
  const t = (action: string, to = "", today = "2026-11-30") => {
    const cls = classifyApproval({ action, to });
    return triage({ action, to }, { setupTopic: cls === "setup" ? setupTopic(action) : undefined, today });
  };
  assert.equal(t("Approve or amend the Dec 1-6 calendar above", "Jordan Doe (owner)").kind, "ceo");
  assert.equal(t("Review and approve this roadmap as the current product direction").kind, "ceo");
  assert.equal(t("Confirm this snapshot is accurate and close the daily revenue cycle", "Jordan").kind, "ceo");
  assert.equal(t("Approve or batch-reject the 6 stalled approval items in the Company Autopilot board").kind, "meta");
  assert.equal(t("Split routine \"Partner refresh and intro drafts\" into two smaller ones", "EarthMind owner").kind, "internal");
  assert.equal(t("Post Instagram carousel (Week 4 item 27)", "Instagram @initech — 2026-11-29 10:01 ET").kind, "expired");
  assert.equal(t("Connect a support mailbox", "Owner").kind, "setup");
  // a question between the company's own bots is the team's call, never the owner's
  assert.equal(t("Decide the Electron desktop app's starting point and infrastructure", "EarthMind CTO").kind, "internal");
  assert.notEqual(t("Decide the Electron desktop app's starting point and infrastructure", "EarthMind CTO and the owner").kind, "internal");
  assert.notEqual(t("Approve MIND plan storage upgrade", "Anthony Conti (owner); Dae for the PostHog access").kind, "internal");
  assert.notEqual(t("Buy the Apple Developer membership ($99)", "Hooli AI CTO").kind, "internal");
  assert.notEqual(t("Merge the desktop scaffold PR", "EarthMind CTO").kind, "internal");
  const owner = (action: string, to = "") => { const x = t(action, to); return x.kind === "owner" ? x.theme : x.kind; };
  assert.equal(owner("Approve the AC2 holding-LLC formation budget — $250 in New York Department of State fees"), "legal");
  assert.equal(owner("Buy the domain umbrellaedge.ai", "Jordan"), "spend");
  assert.equal(owner("Send outreach email (partnership ask)", "Option Alpha (via optionalpha.com contact)"), "outward");
  assert.equal(owner("Post to Pinterest", "@initech (Pinterest)"), "outward");
  assert.equal(owner("Merge Strata PR 127 after CI is green"), "production");
  assert.equal(owner("Send the 8 funnel questions in section 6 to Jordan Doe"), "questions");
  // a calendar that spends or posts is never the CEO's call
  assert.notEqual(t("Approve the campaign brief and email sequence", "Registered non-paying MIND users").kind, "ceo");
  assert.notEqual(t("Decide the storage tier — Professional (1 GB, $199/mo)").kind, "ceo");
});

test("namedDate and partialApproval", () => {
  assert.equal(namedDate("Approve Week 4 remaining posts (Nov 29-30 drafts)", 2026), "2026-11-30");
  assert.equal(namedDate("slot 2026-11-29 10:01", 2026), "2026-11-29");
  assert.equal(namedDate("no date here", 2026), undefined);
  assert.deepEqual(partialApproval(["approve 1,3"]), [1, 3]);
  assert.deepEqual(partialApproval(["Approve 2 and 4"]), [2, 4]);
  assert.equal(partialApproval(["looks good"]), undefined);
  assert.match(digestDoc("Co", "2026-11-30", [], { decidedByCeo: 2, merged: 3, closed: 4 }), /Nothing waits on you/);
});

// ------------------------------------------------------------------------------------------------ the gate in a cycle
test("quality gate: a failing draft goes back once with the reasons, the fixed draft ships with its grade on the card", async () => {
  const f = fake(); const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-v3-")), "u_co"); seedGoals(f, store);
  await f.mind("todos", { action: "create", project_id: "board", title: "Draft the price sheet", spec: { autopilot: { kind: "work", role: "cfo", done: "A price sheet", value: 5, effort: 1 } } });
  let grades = 0;
  const { deps, turns } = rig(store, f, (_b, thread, text) => {
    if (thread.startsWith("Autopilot: grade")) {
      grades++;
      return { ok: true, threadId: "g", finalText: grades === 1 ? '```grade\n{"score": 6, "errors": [{"claim": "Render Postgres $7", "correct": "$6", "source": "https://render.com/pricing"}], "unverified": [], "reasons": ["wrong price"]}\n```' : '```grade\n{"score": 9, "errors": [], "unverified": [], "reasons": []}\n```' };
    }
    if (/did not pass the grader/.test(text)) return { ok: true, threadId: "w", finalText: DELIV("fixed") };
    return { ok: true, threadId: "w", finalText: DELIV("first") };
  });
  const rep = await runCycle(deps, "cycle", new AbortController().signal);
  const row = rep.items[0];
  assert.equal(row.status, "done");
  assert.equal(row.grade, 9);
  assert.equal(row.revised, true);
  assert.ok(row.docId, "shipped");
  assert.match(f.docs.get(row.docId!)!.content, /Line fixed/);
  assert.match(f.docs.get(row.docId!)!.content, /Quality gate: 9\/10 after one revision, 0 factual errors/);
  const back = turns.find((t) => /did not pass the grader/.test(t.text))!;
  assert.match(back.text, /Factual error: "Render Postgres \$7" -> \$6/, "the reasons went back to the author");
  assert.match(back.text, /<<<DRAFT[\s\S]*Line first/, "with the draft being fixed (turns start fresh)");
  assert.match(back.text, /Item: Draft the price sheet/, "and the item's own prompt");
  const card = [...f.todos.values()].find((t) => t.title === "Draft the price sheet")!;
  assert.equal(card.status, "done");
  assert.equal(card.spec.autopilot.grade.score, 9);
  assert.ok((f.comments.get(card.todo_id) ?? []).some((c) => /Quality gate, attempt 1: Grade 6\/10/.test(c)));
  assert.match(rep.summary, /graded 1 \(avg 9.0, 0 held\)/);
});

test("quality gate: still failing after the one revision means blocked with the reason and a held draft, never a deliverable", async () => {
  const f = fake(); const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-v3-")), "u_co"); seedGoals(f, store);
  await f.mind("todos", { action: "create", project_id: "board", title: "Draft the entity plan", spec: { autopilot: { kind: "work", role: "cfo", done: "A plan", value: 5, effort: 1 } } });
  const { deps } = rig(store, f, (_b, thread) => thread.startsWith("Autopilot: grade")
    ? { ok: true, threadId: "g", finalText: '```grade\n{"score": 7, "errors": [], "unverified": [{"claim": "NY publication costs $50"}], "reasons": ["unsourced fee"]}\n```' }
    : { ok: true, threadId: "w", finalText: DELIV("x") });
  const rep = await runCycle(deps, "cycle", new AbortController().signal);
  const row = rep.items[0];
  assert.equal(row.status, "blocked");
  assert.match(row.held ?? "", /below the quality bar after one revision: 7\/10, 1 unverified/);
  assert.equal(row.docId, undefined, "never shipped");
  assert.ok(![...f.docs.values()].some((d) => d.tags.includes("deliverable")));
  assert.ok([...f.docs.values()].some((d) => d.tags.includes("held-draft") && /NOT SHIPPED/.test(d.content)));
  const card = [...f.todos.values()].find((t) => t.title === "Draft the entity plan")!;
  assert.equal(card.status, "blocked");
  assert.equal(card.spec.autopilot.grade.passed, false);
});

// v7.1 (Dec 6 2026): A client's first v7 on-demand cycle held all three routine items: the grader read "applied this cycle" while the
// routine was still old, because the lane applies EXECUTE steps only after a passing grade. The grader now sees the pending steps.
test("v7.1: the grader is told which EXECUTE steps are pending, so 'applied this cycle' is not a factual error before the lane runs", async () => {
  assert.doesNotMatch(gradePrompt({ company: "Co", title: "t", body: "b" }), /PENDING EXECUTE/);
  const f = fake(); const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-v71-")), "u_co"); seedGoals(f, store);
  await f.mind("todos", { action: "create", project_id: "board", title: "Make the build check weekly", spec: { autopilot: { kind: "work", role: "cfo", done: "The routine change applied", value: 5, effort: 1 } } });
  const REPLY = "```markdown\n# Build check weekly\n" + "Why it changes. ".repeat(40) + "\n```\n```autopilot\nRESULT: done\nSUMMARY: retimed\nEXECUTE\nkind: routine_change\ntitle: Make the build check weekly\nroutine: r_7799fe5c66c4\nschedule: 30 1 * * 1\n```";
  const { deps, turns } = rig(store, f, (_b, thread) => thread.startsWith("Autopilot: grade")
    ? { ok: true, threadId: "g", finalText: '```grade\n{"score": 9, "errors": [], "unverified": [], "reasons": []}\n```' }
    : { ok: true, threadId: "w", finalText: REPLY });
  await runCycle(deps, "cycle", new AbortController().signal);
  const g = turns.find((t) => t.thread.startsWith("Autopilot: grade"))!;
  assert.match(g.text, /PENDING EXECUTE STEPS[\s\S]*routine_change: Make the build check weekly \(routine r_7799fe5c66c4\) schedule 30 1 \* \* 1/);
  assert.match(g.text, /NOT a factual error/);
});

// ------------------------------------------------------------------------------------------------ decisions in a cycle
test("decision load: the CEO decides the calendar, the same post action becomes one packet, other actions stay single, the digest lists the top items with a pick", async () => {
  const f = fake(); const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-v3-")), "u_co"); seedGoals(f, store);
  const add = async (action: string, to: string, bot = "co-social") => {
    const r = await f.mind("todos", { action: "create", project_id: "board", title: `Approval needed: ${action}`, spec: { autopilot: { kind: "approval", action, to, bot, draft: `draft for ${action}` } } }) as { todo_id: string };
    f.todos.get(r.todo_id)!.status = "blocked";
    return r.todo_id;
  };
  const cal = await add("Approve or amend the Dec 1-6 calendar above", "Owner", "co-ceo");
  const p1 = await add("Post to Instagram: tip 1", "@co (Instagram)");
  const p2 = await add("Post to Instagram: tip 2", "@co (Instagram)");
  const p3 = await add("Send outreach email (introduction)", "Some Agency (via contact form)");
  const llc = await add("File Articles of Organization with NY Department of State for Co LLC $200 fee", "NY DOS", "co-cfo");
  const { deps, turns } = rig(store, f, () => ({ ok: true, threadId: "t", finalText: "nothing to do" }));
  deps.perCycle = 1;
  const rep = await runCycle(deps, "cycle", new AbortController().signal);
  // the CEO decided the calendar and handed it back as the working direction
  assert.equal(f.todos.get(cal)!.spec.autopilot.decidedBy, "ceo");
  assert.equal(f.todos.get(cal)!.status, "done");
  assert.ok(turns.some((t) => /The CEO approved this as the working direction/.test(t.text)));
  assert.equal(rep.ceoDecided, 1);
  // Dec 12 2026: the two Instagram posts are ONE action on two items, so they are one packet; the outreach email is a different action
  // and stays a single decision (no "Posts and outreach drafts - 3 items" bundle); the LLC filing stays a single decision
  for (const k of [p1, p2]) { assert.equal(f.todos.get(k)!.spec.autopilot.dismissed, "merged"); assert.equal(f.todos.get(k)!.spec.autopilot.decided, undefined); }
  const packet = [...f.todos.values()].find((t) => t.spec.autopilot?.packet)!;
  assert.equal(packet.status, "blocked");
  assert.equal(packet.spec.autopilot.children.length, 2);
  assert.match(packet.title, /Posts and outreach drafts: post instagram - 2 items/);
  assert.equal(packet.spec.autopilot.key, "packet:outward:post instagram");
  assert.match(packet.description, /approve 1,3/);
  assert.equal(f.todos.get(p3)!.status, "blocked");
  assert.equal(f.todos.get(p3)!.spec.autopilot.dismissed, undefined);
  assert.equal(f.todos.get(p3)!.spec.autopilot.theme, "outward");
  assert.equal(f.todos.get(llc)!.status, "blocked");
  assert.equal(f.todos.get(llc)!.spec.autopilot.theme, "legal");
  assert.equal(rep.ownerOpen, 3);
  // the digest: legal first (money and legal before posts), each with a recommended pick and the one-tap approve
  const dg = [...f.docs.values()].find((d) => d.tags.includes("owner-digest"))!;
  assert.match(dg.title, /Owner decisions digest Co 2026-11-30/);
  assert.ok(dg.content.indexOf("File Articles") < dg.content.indexOf("post instagram"));
  assert.match(dg.content, /Recommended: \*\*decide\*\*/);
  assert.match(dg.content, /daebot.live\/autopilot\/digest/);
  assert.equal(store.data.digestDate, "2026-11-30");
  // the owner approves only step 2 of the packet: only that step goes back to its bot
  f.todos.get(packet.todo_id)!.status = "done";
  await f.mind("todos", { action: "comment", todo_id: packet.todo_id, body: "approve 2" });
  turns.length = 0;
  await runCycle({ ...deps, now: () => NOW + 3_600_000 }, "cycle", new AbortController().signal);
  const handed = turns.filter((t) => /The owner APPROVED/.test(t.text));
  assert.equal(handed.length, 1);
  assert.match(handed[0].text, /Post to Instagram: tip 2/);
  assert.equal(f.todos.get(packet.todo_id)!.spec.autopilot.handled, true);
});

test("the CEO's digest picks: a concrete pick per decision; 'decide' and unknown ids are dropped", () => {
  const m = parsePicks('```json\n[{"id": "a", "pick": "Option B: 7-day refunds", "why": "matches the free-first goal"}, {"id": "b", "pick": "decide", "why": "x"}, {"id": "zz", "pick": "approve", "why": "y"}]\n```', ["a", "b"]);
  assert.deepEqual([...m.keys()], ["a"]);
  assert.equal(m.get("a")!.pick, "Option B: 7-day refunds");
  assert.equal(m.get("a")!.by, "ceo");
  assert.equal(parsePicks("no json", ["a"]).size, 0);
});

test("a turn that comes back [aborted] although nobody stopped it is retried once; a grader that never answers is named on the held card", async () => {
  const f = fake(); const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-v3-")), "u_co"); seedGoals(f, store);
  await f.mind("todos", { action: "create", project_id: "board", title: "Draft the price sheet", spec: { autopilot: { kind: "work", role: "cfo", done: "A price sheet", value: 5, effort: 1 } } });
  let work = 0;
  const { deps } = rig(store, f, (_b, thread) => {
    if (thread.startsWith("Autopilot: grade")) return { ok: false, threadId: "g", finalText: "", error: "model request timed out" };
    if (!/price sheet/i.test(thread)) return { ok: true, threadId: "p", finalText: "[]" };
    work++;
    return work === 1 ? { ok: true, threadId: "w", finalText: "[aborted]" } : { ok: true, threadId: "w", finalText: DELIV("ok") };
  });
  const rep = await runCycle(deps, "cycle", new AbortController().signal);
  assert.equal(work, 2, "the aborted work turn was retried once");
  assert.match(rep.items[0].held ?? "", /the grader gave no verdict \(model request timed out\)/);
  assert.equal(rep.items[0].docId, undefined);
});

test("a grader that runs out of time gets one no-tools retry that grades from the text, so the item is graded, not held ungraded", async () => {
  const f = fake(); const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-v3-")), "u_co"); seedGoals(f, store);
  await f.mind("todos", { action: "create", project_id: "board", title: "Draft the price sheet", spec: { autopilot: { kind: "work", role: "cfo", done: "A price sheet", value: 5, effort: 1 } } });
  const graderTexts: string[] = [];
  const { deps } = rig(store, f, (_b, thread, text) => {
    if (thread.startsWith("Autopilot: grade")) {
      graderTexts.push(text);
      return /Do NOT call any tool/.test(text)
        ? { ok: true, threadId: "g", finalText: '```grade\n{"score": 8.6, "errors": [], "unverified": [], "reasons": []}\n```' }
        : { ok: false, threadId: "g", finalText: "", error: "no answer within 9 minutes" };
    }
    if (!/price sheet/i.test(thread)) return { ok: true, threadId: "p", finalText: "[]" };
    return { ok: true, threadId: "w", finalText: DELIV("ok") };
  });
  const rep = await runCycle(deps, "cycle", new AbortController().signal);
  assert.equal(graderTexts.length, 2, "one grader turn, one no-tools retry");
  assert.equal(rep.items[0].grade, 8.6);
  assert.equal(rep.items[0].status, "done");
  assert.ok(rep.items[0].docId, "shipped with its grade");
});

test("work rules ask for a source next to every relied-on claim and a text stand-in for non-text deliverables", () => {
  assert.match(RULES, /source \(a URL you opened in this turn, or the MIND document\) right next to it/);
  assert.match(RULES, /cannot be produced as text in this turn/);
});

test("a turn our own limit stops is reported as over the turn limit, not as a model failure, and is not retried", async () => {
  const f = fake(); const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-v3-")), "u_co"); seedGoals(f, store);
  await f.mind("todos", { action: "create", project_id: "board", title: "Draft the price sheet", spec: { autopilot: { kind: "work", role: "cfo", done: "A price sheet", value: 5, effort: 1 } } });
  let work = 0;
  const { deps } = rig(store, f, (_b, thread, _text, signal) => {
    if (!/price sheet/i.test(thread)) return { ok: true, threadId: "p", finalText: "[]" };
    work++;
    // still working when the limit hits: it honours the abort and comes back "[aborted]", like a real turn does
    return new Promise<TurnOut>((resolve) => signal.addEventListener("abort", () => resolve({ ok: true, threadId: "w", finalText: "[aborted]" }), { once: true }));
  });
  deps.turnTimeoutMs = 50;
  const rep = await runCycle(deps, "cycle", new AbortController().signal);
  assert.equal(work, 1, "a turn our limit stopped is not retried");
  assert.match(rep.items[0].summary, /turn limit while still working \(stopped by the cycle, not a model failure\)/);
  assert.doesNotMatch(rep.items[0].summary, /model request failed/);
});

// ------------------------------------------------------------------------------------------------ v3.4 packet re-triage
test("v3.4: a packet's steps are re-triaged each cycle: past posts dropped, team asks and reconnects leave, repeats collapse", async () => {
  const f = fake(); const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-v34-")), "u_co"); seedGoals(f, store);
  const merged = async (action: string, to: string, bot = "co-social") => {
    const r = await f.mind("todos", { action: "create", project_id: "board", title: `Approval needed: ${action}`, spec: { autopilot: { kind: "approval", action, to, bot, dismissed: "merged", handled: true } } }) as { todo_id: string };
    f.todos.get(r.todo_id)!.status = "done";
    return r.todo_id;
  };
  const past = await merged("Post Instagram carousel (Week 4 item 27)", "Instagram @co - 2026-11-29 10:00");
  const team = await merged("Run mind_remember on co-dae with owner_check filled", "main session (Daebot)", "co-ceo");
  const gh = await merged("Reconnect GitHub in Apps (MIND Settings > Apps > GitHub > Reconnect)", "the owner", "co-ceo");
  const real = await merged("Send outreach email (introduction)", "Some Agency (via contact form)");
  const kids = [past, team, gh, real].map((id) => ({ id, action: f.todos.get(id)!.spec.autopilot.action, to: f.todos.get(id)!.spec.autopilot.to, bot: f.todos.get(id)!.spec.autopilot.bot }));
  kids.push({ ...kids[3], id: "gone" });   // a repeat of the outreach step
  const pk = await f.mind("todos", { action: "create", project_id: "board", title: "Approval needed: Other decisions - 5 items", spec: { autopilot: { kind: "approval", packet: true, theme: "outward", children: kids, key: "packet:outward" } } }) as { todo_id: string };
  f.todos.get(pk.todo_id)!.status = "blocked";
  const { deps } = rig(store, f, () => ({ ok: true, threadId: "t", finalText: "nothing to do" }));
  const rep = await runCycle(deps, "cycle", new AbortController().signal);
  const packet = f.todos.get(pk.todo_id)!;
  assert.deepEqual(packet.spec.autopilot.children.map((k: any) => k.id), [real], "only the real owner step stays");
  assert.match(packet.title, /Posts and outreach drafts - 1 item$/);
  assert.equal(rep.retriaged, 4);
  // the team ask became ordinary board work; the reconnect is the one setup ask; the past post stays closed
  assert.equal(f.todos.get(team)!.spec.autopilot.dismissed, "internal");
  assert.ok([...f.todos.values()].some((t) => t.spec.autopilot?.kind === "work" && /Run mind_remember/.test(t.title)));
  assert.equal(f.todos.get(gh)!.spec.autopilot.theme, "setup");
  assert.notEqual(f.todos.get(gh)!.status, "done");
  assert.equal(f.todos.get(past)!.status, "done");
  assert.equal(rep.ownerOpen, 1);
});

test("v3.4 classifier: reconnects, connector requests and monitoring are setup; 'until launch' is a time; a bundled legal ask stays the owner's", () => {
  assert.equal(classifyApproval({ action: "Reconnect GitHub Actions connector in MIND Apps", to: "user" }), "setup");
  assert.equal(classifyApproval({ action: "Request Discord connector setup for theastraway account", to: "Vandelay team" }), "setup");
  assert.equal(classifyApproval({ action: "Connect a support mailbox or channel so inbox triage has a source, or tell me to stand this routine down until launch.", to: "Jordan (owner)" }), "setup");
  assert.equal(classifyApproval({ action: "Set up CI visibility and uptime monitoring", to: "web-engineer bot" }), "setup");
  assert.notEqual(classifyApproval({ action: "Confirm legal entity name, supply Strata UUIDs, and reconnect Stripe", to: "Anthony" }), "setup");
  const today = "2026-12-01";
  assert.equal(triage({ action: "Review and approve the November 2026 monthly finance summary for filing", to: "Jordan (owner)" }, { today }).kind, "ceo");
  assert.equal(triage({ action: "Review and clear the November 2026 monthly close blockers", to: "Anthony (owner)" }, { today }).kind, "owner");
  assert.equal(triage({ action: "Tag and consolidate loose MIND items", to: "main Daebot session" }, { today }).kind, "internal");
  assert.equal(triage({ action: "Set workspace_id to ws_personal_Co on both MIND projects", to: "Jordan (owner) or the main Daebot session" }, { today }).kind, "internal");
});

// v7.2 (Dec 7 2026): the Dec 6 cycles held drafts on one to three small factual errors the grader had already corrected (a post count,
// a weekday), with nothing unverified. Those get one narrow correction pass and a third grade; anything else after the revision is held.
test("v7.2: a revision held only on corrected factual errors gets one correction pass and ships when the third grade passes", async () => {
  const f = fake(); const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-v72-")), "u_co"); seedGoals(f, store);
  await f.mind("todos", { action: "create", project_id: "board", title: "Draft the price sheet", spec: { autopilot: { kind: "work", role: "cfo", done: "A price sheet", value: 5, effort: 1 } } });
  let grades = 0;
  const { deps, turns } = rig(store, f, (_b, thread, text) => {
    if (thread.startsWith("Autopilot: grade")) {
      grades++;
      if (grades === 1) return { ok: true, threadId: "g", finalText: '```grade\n{"score": 6, "errors": [{"claim": "Render Postgres $7", "correct": "$6"}], "unverified": [], "reasons": ["wrong price"]}\n```' };
      if (grades === 2) return { ok: true, threadId: "g", finalText: '```grade\n{"score": 6, "errors": [{"claim": "Total posts: 98", "correct": "96 (28+28+24+16)"}], "unverified": [], "reasons": ["count"]}\n```' };
      return { ok: true, threadId: "g", finalText: '```grade\n{"score": 9, "errors": [], "unverified": [], "reasons": []}\n```' };
    }
    if (/correction pass/.test(text)) return { ok: true, threadId: "w", finalText: DELIV("corrected") };
    if (/did not pass the grader/.test(text)) return { ok: true, threadId: "w", finalText: DELIV("fixed") };
    return { ok: true, threadId: "w", finalText: DELIV("first") };
  });
  const rep = await runCycle(deps, "cycle", new AbortController().signal);
  const row = rep.items[0];
  assert.equal(grades, 3);
  assert.equal(row.status, "done");
  assert.equal(row.corrected, true);
  assert.equal(row.grade, 9);
  assert.match(f.docs.get(row.docId!)!.content, /Line corrected/);
  assert.match(f.docs.get(row.docId!)!.content, /Quality gate: 9\/10 after one revision and a correction pass, 0 factual errors/);
  const cp = turns.find((t) => /correction pass/.test(t.text))!;
  assert.match(cp.text, /"Total posts: 98" -> 96 \(28\+28\+24\+16\)/);
  assert.match(cp.text, /<<<DRAFT[\s\S]*Line fixed/, "it corrects the revision, not the first draft");
  const g3 = turns.filter((t) => t.thread.startsWith("Autopilot: grade"))[2];
  assert.match(g3.text, /RE-GRADE[\s\S]*Total posts: 98/, "the third grade is anchored to the second");
});

test("v7.2: an unverified claim, an error without a correction, or more than 3 errors after the revision is still held, no correction pass", async () => {
  for (const second of [
    '{"score": 6, "errors": [{"claim": "Total posts: 98", "correct": "96"}], "unverified": [{"claim": "NY fee $50"}], "reasons": []}',
    '{"score": 6, "errors": [{"claim": "Total posts: 98"}], "unverified": [], "reasons": []}',
    '{"score": 6, "errors": [{"claim": "a", "correct": "b"}, {"claim": "c", "correct": "d"}, {"claim": "e", "correct": "f"}, {"claim": "g", "correct": "h"}], "unverified": [], "reasons": []}',
  ]) {
    const f = fake(); const store = new AutopilotStore(mkdtempSync(join(tmpdir(), "ap-v72-")), "u_co"); seedGoals(f, store);
    await f.mind("todos", { action: "create", project_id: "board", title: "Draft the price sheet", spec: { autopilot: { kind: "work", role: "cfo", done: "A price sheet", value: 5, effort: 1 } } });
    let grades = 0;
    const { deps, turns } = rig(store, f, (_b, thread) => thread.startsWith("Autopilot: grade")
      ? { ok: true, threadId: "g", finalText: "```grade\n" + (++grades === 1 ? '{"score": 6, "errors": [{"claim": "x", "correct": "y"}], "unverified": [], "reasons": []}' : second) + "\n```" }
      : { ok: true, threadId: "w", finalText: DELIV("x") });
    const rep = await runCycle(deps, "cycle", new AbortController().signal);
    assert.equal(rep.items[0].status, "blocked");
    assert.equal(grades, 2);
    assert.ok(!turns.some((t) => /correction pass/.test(t.text)));
    assert.match(rep.items[0].held ?? "", /^below the quality bar after one revision: 6\/10/);
  }
});
