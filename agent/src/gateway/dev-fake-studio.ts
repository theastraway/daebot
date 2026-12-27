// Dev/test only: a seeded office for the fake runtime (dev-fake.ts), so the Studio can be opened, screenshotted and judged on a laptop
// and a phone without a MIND account. Real assembler (studio/index.ts), fake facts: a small agency with five departments, a dozen
// tasks in every state, two things waiting on the user, bot talk between islands, a pipeline, counters and a few teammates.
// Nothing here is imported by the gateway itself.
import { readFileSync } from "node:fs";
import { assembleStudio, PROTOCOL_RULES } from "../studio/index.ts";
import { withActivity } from "../studio/activity.ts";
import type { BotActivity } from "../studio/activity.ts";
import type { StudioInput, StudioRowIn, StudioView, TeamView } from "../studio/index.ts";
import type { BoardStatus } from "../board/board.ts";
import type { StudioStore } from "../studio/store.ts";
import type { AuditRow } from "../studio/audit.ts";
import type { OutsideDesks } from "../studio/outside.ts";
import type { StudioLayout } from "../studio/layout.ts";
import { goalViews } from "../studio/goals.ts";
import type { GoalRollup } from "../studio/goals.ts";

const MIN = 60_000;
const BOTS = [
  { id: "b-scout", slug: "scout", name: "Scout", color: "#5ee0ff", face: "researcher", department: "Research", purpose: "Finds leads, competitors and sources; files briefs in MIND." },
  { id: "b-quill", slug: "quill", name: "Quill", color: "#ff9a3d", face: "creator", department: "Content", purpose: "Writes posts, emails and landing copy in your voice." },
  { id: "b-pixel", slug: "pixel", name: "Pixel", color: "#a98bff", face: "concierge", department: "Content", purpose: "Designs images, decks and thumbnails.", reportsTo: "quill" },
  { id: "b-forge", slug: "forge", name: "Forge", color: "#7dff9a", face: "builder", department: "Engineering", purpose: "Builds and ships code, opens PRs, runs tests." },
  { id: "b-lens", slug: "lens", name: "Lens", color: "#ff7ad9", face: "skeptic", department: "Engineering", purpose: "Reviews every PR before it ships.", reportsTo: "forge" },
  { id: "b-ledger", slug: "ledger", name: "Ledger", color: "#ffd25a", face: "analyst", department: "Operations", purpose: "Invoices, bills and the weekly numbers." },
];

const PROJECTS = { launch: { id: "p-launch", name: "Spring launch" }, site: { id: "p-site", name: "New website" }, ops: { id: "p-ops", name: "Back office" } };

function row(id: string, bot: string | undefined, session: string, sessionTitle: string, title: string, status: BoardStatus, ago: number, now: number, extra: Partial<StudioRowIn> = {}): StudioRowIn {
  return { id, sessionId: session, sessionTitle, title, status, updatedAt: now - ago * MIN, ...(bot ? { bot } : {}), ...extra } as StudioRowIn;
}

/** Dev review state: tasks approved or sent back on the Deliverables shelf (key "sessionId/taskId"). */
export interface FixtureReview { accepted: Set<string>; reopened: Set<string>; /** Today room: tasks marked done / trashed ("sessionId/taskId"), conversations trashed (exchange id). */ done?: Set<string>; trashed?: Set<string>; hidden?: Set<string> }

/** Bots hired and proposals filed in the dev server (dev-fake-bots.ts), laid over the seeded office. */
export interface StudioExtras { bots?: StudioInput["bots"]; proposals?: StudioInput["proposals"] }

let fixedShift: number | undefined;
export function studioFixtureInput(now = Date.now(), review?: FixtureReview, extra: StudioExtras = {}): StudioInput {
  // DEV_FAKE_STUDIO_INPUT=<file.json>: preview another office shape (a StudioInput saved with "at": its capture time; every time in it is
  // shifted so it reads as captured just now). Local screenshots only; the file never ships.
  const file = process.env.DEV_FAKE_STUDIO_INPUT;
  if (file) {
    const raw = JSON.parse(readFileSync(file, "utf8")) as StudioInput & { at: number };
    // Shift once per process, so every render shows the same clock times; elapsed time still moves with now.
    const dt = (fixedShift ??= now - raw.at);
    const sh = <T extends { at?: number; updatedAt?: number; nextDueAt?: number }>(x: T): T => ({ ...x, ...(x.at ? { at: x.at + dt } : {}), ...(x.updatedAt ? { updatedAt: x.updatedAt + dt } : {}), ...(x.nextDueAt ? { nextDueAt: x.nextDueAt + dt } : {}) });
    return { ...raw, now, ...(raw.dayStart ? { dayStart: raw.dayStart + dt } : {}), sessions: raw.sessions.map(sh), rows: raw.rows.map(sh), runs: (raw.runs ?? []).map(sh), scheduled: (raw.scheduled ?? []).map(sh), runningRoutines: (raw.runningRoutines ?? []).map(sh) };
  }
  const proof = { at: now - 4 * MIN, calls: 9, failed: 0, blocked: 0, unverified: false, verified: true, model: "qwen/qwen3.8-flash", tier: "coder" } as StudioRowIn["proof"];
  const rows: StudioRowIn[] = [
    row("t1", undefined, "s-main", "Plan the spring launch", "Split the launch into tasks for the team", "ready_to_test", 50, now, { project: PROJECTS.launch, lifeId: "l1", proof }),
    row("t2", undefined, "s-main", "Plan the spring launch", "Approve the launch budget of $1,200", "stopped", 6, now, { project: PROJECTS.launch, question: "Spend $1,200 on launch ads across Meta and Google this month?" }),
    row("t3", "b-scout", "s-scout", "Competitor sweep", "Research the top three competitors", "ready_to_test", 120, now, { project: PROJECTS.launch, lifeId: "l2" }),
    row("t4", "b-scout", "s-scout", "Competitor sweep", "Find 40 qualified leads in Westchester", "in_progress", 3, now, { project: PROJECTS.launch }),
    row("t5", "b-quill", "s-quill", "Launch emails", "Draft the three-email launch sequence", "in_progress", 2, now, { project: PROJECTS.launch }),
    row("t6", "b-quill", "s-quill", "Launch emails", "Write the announcement post", "not_started", 30, now, { project: PROJECTS.launch }),
    row("t7", "b-pixel", "s-pixel", "Launch visuals", "Design the hero image and three ad sizes", "in_progress", 8, now, { project: PROJECTS.site }),
    row("t8", "b-forge", "s-forge", "New website", "Build the pricing page", "in_progress", 1, now, { project: PROJECTS.site, proof }),
    row("t9", "b-forge", "s-forge", "New website", "Wire the waitlist form to MIND", "not_started", 40, now, { project: PROJECTS.site }),
    row("t10", "b-lens", "s-lens", "Review queue", "Review PR #212 pricing page", "stopped", 4, now, { project: PROJECTS.site, question: "The PR changes the public pricing copy. Merge it as is?" }),
    row("t11", "b-ledger", "s-ledger", "November close", "Send the five open invoices", "ready_to_test", 200, now, { project: PROJECTS.ops, lifeId: "l3" }),
    row("t12", "b-ledger", "s-ledger", "November close", "Reconcile the card statement", "not_started", 300, now, { project: PROJECTS.ops }),
    row("t13", "b-quill", "s-quill", "Launch emails", "Landing page copy, v2 (filed to MIND)", "ready_to_test", 25, now, { project: PROJECTS.site, lifeId: "l4" }),
  ];
  for (const r of rows) {
    const key = `${r.sessionId}/${r.id}`;
    if (review?.reopened.has(key)) r.status = "in_progress";
    else if (review?.accepted.has(key) && r.status === "ready_to_test") r.acceptedAt = now;
    if (review?.trashed?.has(key)) { r.closedAt = now; r.closedAs = "trash"; } else if (review?.done?.has(key)) { r.closedAt = now; r.closedAs = "done"; }
  }
  return {
    main: { name: "Dae", color: "#ffd25a" },
    bots: [...BOTS, ...(extra.bots ?? []).filter((b) => !BOTS.some((x) => x.slug === b.slug))],
    ...(extra.proposals ? { proposals: extra.proposals } : {}),
    sessions: [
      { id: "s-main", title: "Plan the spring launch", updatedAt: now - 6 * MIN },
      { id: "s-scout", title: "Competitor sweep", updatedAt: now - 3 * MIN, bot: "b-scout", running: true },
      { id: "s-quill", title: "Launch emails", updatedAt: now - 2 * MIN, bot: "b-quill", running: true },
      { id: "s-pixel", title: "Launch visuals", updatedAt: now - 8 * MIN, bot: "b-pixel" },
      { id: "s-forge", title: "New website", updatedAt: now - MIN, bot: "b-forge", running: true },
      { id: "s-lens", title: "Review queue", updatedAt: now - 4 * MIN, bot: "b-lens" },
      { id: "s-ledger", title: "November close", updatedAt: now - 200 * MIN, bot: "b-ledger" },
    ],
    rows,
    pending: [{ id: "perm-1", sessionId: "s-forge", tool: "bash: npm publish" }],
    exchanges: ([
      { id: "x1", a: "b-quill", b: "b-scout", updatedAt: now - 2 * MIN, count: 6, last: { from: "b-scout", text: "Top objection in the reviews is setup time; lead with the 5-minute start.", at: now - 2 * MIN, kind: "reply" } },
      { id: "x2", a: "b-forge", b: "b-lens", updatedAt: now - 4 * MIN, count: 4, last: { from: "b-lens", text: "Two nits on the pricing table; the public copy change needs your OK.", at: now - 4 * MIN, kind: "reply" } },
      { id: "x3", a: "main", b: "b-pixel", updatedAt: now - 9 * MIN, count: 3, last: { from: "main", text: "Use the warm yellow from the brand kit for the hero.", at: now - 9 * MIN, kind: "message" } },
    ] as StudioInput["exchanges"]).map((x) => (review?.hidden?.has(x.id ?? "") && x.last ? { ...x, hiddenAt: x.last.at } : x)),
    chip: { mode: "auto", model: "qwen/qwen3.8-flash", tier: "coder" },
    now,
    counters: { "b-scout": [{ name: "leads", value: 27, at: now - 3 * MIN }], "b-ledger": [{ name: "invoices sent", value: 5, at: now - 200 * MIN }] },
    pipelines: {
      content: { department: "content", createdAt: now - 600 * MIN, updatedAt: now - 2 * MIN, stages: [
        { name: "Research", bot: "scout", status: "done", at: now - 300 * MIN },
        { name: "Draft", bot: "quill", status: "running", at: now - 2 * MIN },
        { name: "Design", bot: "pixel", status: "todo", at: now },
        { name: "Review", status: "todo", at: now },
      ], log: [{ at: now - 300 * MIN, stage: "Research", status: "done", by: "Scout" }, { at: now - 2 * MIN, stage: "Draft", status: "running", by: "Quill" }] },
    },
    scheduled: [
      { id: "r1", name: "Monday numbers", bot: "b-ledger", nextDueAt: now + 18 * 60 * MIN, enabled: true },
      { id: "r2", name: "Morning competitor brief", bot: "b-scout", nextDueAt: now + 20 * 60 * MIN, enabled: true },
      { id: "r3", name: "Weekly content plan", bot: "b-quill", nextDueAt: now + 50 * 60 * MIN, enabled: true },
      { id: "r4", name: "Nightly dependency check", bot: "b-lens", nextDueAt: now + 9 * 60 * MIN, enabled: true },
    ],
    // Scheduled reports (routine runs): what the bots found on their own timers. Fake, like everything in this file.
    runs: [
      { bot: "b-scout", routine: "r2", name: "Morning competitor brief", at: now - 4 * 60 * MIN, status: "ok", model: true, threadId: "s-scout", filed: 1, title: "Competitor brief - two rivals cut prices this week", result: "Competitor brief - two rivals cut prices this week **Acme dropped its starter plan to $19.** Northwind added a free tier with a 3-seat cap." },
      { bot: "b-ledger", routine: "r1", name: "Monday numbers", at: now - 6 * 60 * MIN, status: "ok", model: true, threadId: "s-ledger", filed: 1, title: "Weekly numbers - revenue $18,420, up 6%", result: "Weekly numbers - revenue $18,420, up 6% **Five invoices are open, $3,150 in total.** The oldest is 21 days past due." },
      { bot: "b-lens", routine: "r4", name: "Nightly dependency check", at: now - 11 * 60 * MIN, status: "ok", model: true, threadId: "s-lens", filed: 0, title: "Dependency check - one high-severity advisory", result: "Dependency check - one high-severity advisory **Upgrade the image library to 4.2.1.** No other advisories." },
      { bot: "b-quill", routine: "r3", name: "Weekly content plan", at: now - 26 * 60 * MIN, status: "ok", model: true, threadId: "s-quill", filed: 1, title: "Content plan - five posts for the launch week", result: "Content plan - five posts for the launch week **Lead with the 5-minute setup story.**" },
    ],
    runningRoutines: [],
  };
}

export function studioFixture(now = Date.now(), o: { review?: FixtureReview; store?: StudioStore; extra?: StudioExtras; layout?: StudioLayout } = {}): StudioView {
  // A captured input (DEV_FAKE_STUDIO_INPUT) brings its own bots, so the fixture's office layout does not apply to it.
  const input = { ...studioFixtureInput(now, o.review, o.extra), ...(o.layout && !process.env.DEV_FAKE_STUDIO_INPUT ? { layout: o.layout } : {}) };
  const view = withActivity(assembleStudio(input), activityFixture(now));
  if (!o.store) return view;
  return { ...view, goals: goalViews(o.store.goals(), input.rows, WORK_ROLLUPS, new Date(now).toISOString().slice(0, 10)) };
}

/** The fake MIND to-do rollups of the three fixture projects (what GET /projects/:id/progress answers in dev). */
export const WORK_ROLLUPS: Record<string, GoalRollup> = {
  "p-launch": { total: 9, done: 4, in_progress: 2, blocked: 1, waiting_on_reply: 1 },
  "p-site": { total: 6, done: 2, in_progress: 2, blocked: 0, waiting_on_reply: 0 },
  "p-ops": { total: 4, done: 3, in_progress: 0, blocked: 1, waiting_on_reply: 0 },
};

/** Two company goals for the dev office, linked to the fixture projects (the third project is left unlinked, to show the Projects-room picker). */
export function seedGoals(store: StudioStore, now = Date.now()): void {
  if (store.goals().length) return;
  const day = (d: number) => new Date(now + d * 86_400_000).toISOString().slice(0, 10);
  const [a] = store.saveGoal({ title: "Launch Spring and reach 50 paying customers", measure: "50 customers", target: day(45) });
  store.linkProject(a.id, { id: PROJECTS.launch.id, name: PROJECTS.launch.name });
  store.linkProject(a.id, { id: PROJECTS.site.id, name: PROJECTS.site.name });
  store.saveGoal({ title: "Close every month in 3 days", measure: "Books closed by day 3", target: day(-2) });
}

/** A fake MIND REST for the Projects room in dev (/workspaces, /profile, /workspaces/:ws/projects, /todos, /projects/:id/progress). */
export function fakeMindRest(now = Date.now()): (r: { method: string; path: string; query?: Record<string, string> }) => Promise<unknown> {
  const iso = (minAgo: number) => new Date(now - minAgo * MIN).toISOString();
  const ws = { workspace_id: "ws_studio_dev", name: "Studio dev company", kind: "team", role: "owner" };
  const projects = Object.values(PROJECTS).map((p, i) => ({ item_id: p.id, workspace_id: ws.workspace_id, title: p.name, stage: "active", portal_status: i === 2 ? "scoped" : "in_progress", updated_at: iso(30 * (i + 1)) }));
  const todo = (id: string, pid: string, title: string, status: string, extra: Record<string, unknown> = {}) => ({ todo_id: id, project_id: pid, project_title: Object.values(PROJECTS).find((p) => p.id === pid)?.name, workspace_id: ws.workspace_id, title, status, priority: "medium", updated_at: iso(20), ...extra });
  const todos = [
    todo("td1", "p-launch", "Book the launch webinar", "done"), todo("td2", "p-launch", "Pick the launch date", "done"), todo("td3", "p-launch", "Approve ad budget", "open", { waiting_on_reply: true }),
    todo("td4", "p-launch", "Press list", "in_progress"), todo("td5", "p-site", "Pricing page copy", "in_progress"), todo("td6", "p-site", "Hero image", "done"),
    todo("td7", "p-ops", "Card statement", "blocked"), todo("td8", "p-ops", "Send invoices", "done"),
  ];
  return async (r) => {
    if (r.path === "/workspaces") return { workspaces: [ws] };
    if (r.path === "/profile") return { profile: { username: "dev.owner" } };
    if (/^\/workspaces\/[^/]+\/projects$/.test(r.path)) return { projects };
    if (r.path === "/todos") return { todos: todos.filter((t) => !r.query?.project_id || t.project_id === r.query.project_id) };
    const pm = /^\/projects\/([^/]+)\/progress$/.exec(r.path);
    if (pm) return { progress: WORK_ROLLUPS[decodeURIComponent(pm[1])] ?? { total: 0 } };
    throw Object.assign(new Error("not in the dev fixture"), { status: 404 });
  };
}

/** The desk bubbles of the fixture office (what GET /studio/live adds as `activity`). */
/** Dev only: GET /studio/mymind as a hosted daebot.live would answer it for someone who owns a dozen MINDs (MIND reporting stats).
 *  MYMIND_N=<n> sets how many tenants (to try the ring layout at 1..150); MYMIND_STATS=0 drops the stats (an older MIND). */
export function mymindFixture(now = Date.now(), n = Number(process.env.MYMIND_N ?? 12), stats = process.env.MYMIND_STATS !== "0") {
  const names = ["Contoso Adjustments", "Initech", "Umbrella", "Bright Harbor", "MIND Academy", "Opus Videos", "Security MIND", "EarthMind", "Evie", "Rivera Group", "Daebot Labs", "Field Notes"];
  const docs = [18420, 6310, 9875, 412, 2204, 1388, 960, 3540, 127, 5120, 744, 58];
  const ages = [0.4, 2, 9, 30, 70, 5, 200, 0.05, 400, 26, 1.5, 900]; // hours since the newest document
  const tenants = Array.from({ length: Math.max(0, n) }, (_, i) => {
    const base = names[i % names.length]!;
    const label = i < names.length ? base : `${base} ${Math.floor(i / names.length) + 1}`;
    const username = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") + "_" + (0x1a2b3c + i * 977).toString(16).slice(-6);
    return { username, label, active: false, ...(stats ? { documents: Math.round(docs[i % docs.length]! * (1 + (i >= names.length ? 0.3 : 0))), lastAt: now - ages[i % ages.length]! * 3_600_000 } : {}) };
  });
  return { me: { username: "anthonyjconti", label: "Anthony Conti", active: true, ...(stats ? { documents: 48210, lastAt: now - 4 * 60_000 } : {}) }, tenants, hosted: true, at: now };
}

export function activityFixture(now = Date.now()): Record<string, BotActivity> {
  const W = 128_000;
  const ctx = (used: number) => ({ contextLeft: Math.round(100 * (1 - used / W)), contextUsed: used, contextWindow: W });
  return {
    "b-forge": { doing: "Running tests", at: now - 20_000, kind: "work", ...ctx(79_400) },
    "b-scout": { doing: "Reading g2.com/products/reviews", at: now - 9_000, kind: "work", ...ctx(31_000) },
    "b-quill": { doing: "Editing launch-email-2.md", at: now - 4_000, kind: "work", ...ctx(112_600) },
  };
}

/** GET /spend-caps as MIND answers it for the fixture bots (keyed by slug): caps on four, spend without a cap on one. */
export function spendCapsFixture(): Record<string, unknown> {
  const v = (usd: number | null, period: "daily" | "weekly" | "monthly", spent: number) => {
    const pct = usd ? Math.round((100 * spent) / usd) : null;
    return { cap: usd ? { usd, period, alertPct: 80 } : null, period, spentUsd: spent, remainingUsd: usd ? Math.max(0, usd - spent) : null, pct, reached: !!usd && spent >= usd, alert: !!usd && (pct ?? 0) >= 80, periodStart: null, resetsAt: new Date(Date.now() + 5 * 86_400_000).toISOString() };
  };
  return { source: "mind", caps: { account: v(50, "monthly", 21.4), bots: { scout: v(5, "monthly", 3.1), quill: v(null, "monthly", 0.84), pixel: v(5, "monthly", 1.2), forge: v(20, "weekly", 17.6), lens: v(2, "weekly", 2.05) }, alert: true, reached: false } };
}


export function teamFixture(now = Date.now()): TeamView {
  const sum = (usd: number, cf: number, k = 1) => ({ turns: 42 * k, costUsd: usd, frontierUsd: cf, known: 40 * k, byTier: {
    frontier: { turns: 3 * k, costUsd: usd * 0.4, tokensIn: 90_000 * k, tokensOut: 12_000 * k, verified: 3 * k },
    coder: { turns: 27 * k, costUsd: usd * 0.55, tokensIn: 610_000 * k, tokensOut: 70_000 * k, verified: 22 * k },
    reflex: { turns: 12 * k, costUsd: usd * 0.05, tokensIn: 112_000 * k, tokensOut: 14_000 * k, verified: 10 * k },
  } });
  return { at: now, mode: "auto", consultBeforeDone: false, tiers: [{ tier: "frontier", model: "anthropic/claude-opus-5.5", use: "advisor" }, { tier: "coder", model: "qwen/qwen3.8-flash", use: "worker" }, { tier: "reflex", model: "qwen/qwen3.8-flash:free", use: "scout" }], frontierSpentUsd: 0.42, frontierCapUsd: 5, today: sum(1.86, 14.9), all: sum(38.2, 301, 20), protocol: PROTOCOL_RULES, guards: [] };
}

/** Three teammates for the dev office (MIND usernames are made up). */
export function seedPeople(store: StudioStore): void {
  if (store.people().length) return;
  store.addPerson({ username: "maya.ortiz", label: "Maya Ortiz", role: "Design lead", department: "Content" });
  store.addPerson({ username: "sam.lee", label: "Sam Lee", role: "Sales", department: "Research" });
  store.addPerson({ username: "jordan.k", label: "Jordan Kim", role: "Ops manager", department: "Operations" });
}

/** The Meeting-room transcripts behind the three fixture exchanges, in the GET /exchanges/:id shape (dev only, so the room can be opened and screenshotted). */
export function exchangeFixture(id: string, now = Date.now()): Record<string, unknown> | undefined {
  const MIN = 60_000;
  const party = (bid: string) => {
    if (bid === "main") return { id: "main", kind: "main", name: "Dae" };
    const b = BOTS.find((x) => x.id === bid);
    return b ? { id: b.id, kind: "bot", name: b.name, slug: b.slug, face: b.face, color: b.color } : undefined;
  };
  const scripts: Record<string, { a: string; b: string; lines: [string, string, number][] }> = {
    x1: { a: "b-quill", b: "b-scout", lines: [
      ["b-quill", "Drafting the launch email. What do the reviews say people worry about most?", 14],
      ["b-scout", "Pulled 212 reviews from G2 and Capterra. Setup time comes up in 41 of them, price in 18.", 12],
      ["b-quill", "Any quotes I can use word for word?", 9],
      ["b-scout", "\"We were live before lunch\" (4 stars, ops lead at a 30-person agency). Filed the list to MIND under Spring launch.", 7],
      ["b-quill", "Good. I'll open with the five-minute start and answer price in the PS.", 4],
      ["b-scout", "Top objection in the reviews is setup time; lead with the 5-minute start.", 2],
    ] },
    x2: { a: "b-forge", b: "b-lens", lines: [
      ["b-forge", "PR #212 is up: pricing page, new table, annual toggle.", 11],
      ["b-lens", "Tests pass. The toggle keeps its state on reload, good.", 8],
      ["b-forge", "Anything blocking?", 6],
      ["b-lens", "Two nits on the pricing table; the public copy change needs your OK.", 4],
    ] },
    x3: { a: "main", b: "b-pixel", lines: [
      ["main", "Hero image for the launch page: warm, real desk, no stock look.", 20],
      ["b-pixel", "Three options in the thread. I'd go with the second one.", 15],
      ["main", "Use the warm yellow from the brand kit for the hero.", 9],
    ] },
  };
  const sc = scripts[id];
  if (!sc) return undefined;
  const messages = sc.lines.map(([from, text, ago], i) => ({ id: `m${i}`, from, text, at: now - ago * MIN, kind: i === 0 || from === sc.lines[i - 1][0] ? "message" : "reply" }));
  return { id, a: party(sc.a), b: party(sc.b), createdAt: messages[0].at, updatedAt: messages[messages.length - 1].at, seenAt: now, messages, readOnly: true };
}

/** The Audit room's dev rows: what the trail looks like after a working day (written through the real AuditLog by dev-fake.ts). */
export function auditFixture(now = Date.now()): AuditRow[] {
  const r = (id: string, ago: number, bot: string, session: string, tool: string, cls: AuditRow["cls"], action: string, outcome: AuditRow["outcome"], extra: Partial<AuditRow> = {}): AuditRow => ({ id, at: now - ago * MIN, bot, session, tool, cls, action, outcome, ...extra });
  return [
    r("a01", 300, "b-ledger", "s-ledger", "mind_mail", "outward", "Send an email", "approved", { target: "@northwind.com", by: "owner" }),
    r("a02", 296, "b-ledger", "s-ledger", "mind_mail", "outward", "Send an email", "approved", { target: "@contoso.io", by: "owner" }),
    r("a03", 190, "b-scout", "s-scout", "web_fetch", "outward", "Open a web page with a query", "allowed", { target: "www.g2.com" }),
    r("a04", 185, "b-scout", "s-scout", "web_fetch", "outward", "Open a web page with a query", "allowed", { target: "www.capterra.com" }),
    r("a05", 120, "b-scout", "s-scout", "web_fetch", "outward", "Send data to a website (POST)", "blocked", { target: "api.leadlist.example", by: "gate", reason: "peer: peer request has no decision receipt (blind job)" }),
    r("a06", 60, "main", "s-main", "github__create_pull_request", "outward", "Use create_pull_request in github", "allowed", { target: "github" }),
    r("a07", 45, "b-quill", "s-quill", "mind_remember", "public", "Post to your MIND feed", "denied", { by: "owner" }),
    r("a08", 30, "b-forge", "s-forge", "bash", "write", "Run a command on this computer", "approved", { by: "rule", reason: "your rule: always allow npm test" }),
    r("a09", 12, "b-forge", "s-forge", "vercel__deploy", "irreversible", "Use deploy in vercel", "asked", { target: "vercel", by: "gate", reason: "danger: deploys to production; ask the user first" }),
    r("a10", 6, "b-lens", "s-lens", "github__merge_pull_request", "irreversible", "Use merge_pull_request in github", "expired", { target: "github", by: "owner" }),
    r("a11", 3, "b-scout", "s-scout", "web_fetch", "outward", "Open a web page with a query", "failed", { target: "news.ycombinator.com", reason: "HTTP 503" }),
  ];
}

/** Two outside agents for the dev floor: a Claude Code session working now and a Grok session that went quiet (grey). */
export function seedOutside(book: OutsideDesks, owner = "owner", now = Date.now()): void {
  book.beat(owner, { name: "Claude Code", kind: "claude-code", status: "working", task: "Refactor the billing webhooks", url: "https://github.com/acme/app/pull/88" }, now - 40_000);
  book.beat(owner, { name: "Grok research", kind: "grok", status: "idle", task: "Market sizing for the spring launch" }, now - 22 * 60_000);
}

/** The bots as the layout builder sees them (dev-fake.ts runs a real StudioBuilder over them, so "Edit office" really edits). */
export const layoutBots = () => BOTS.map((b) => ({ id: b.id, name: b.name, department: b.department, purpose: b.purpose }));
