// Hiring approvals and ready-made teams: the proposal store, bot_manage's proposal path (a turn the owner did not start files a proposal
// instead of creating), and the REST routes (approve makes the bot exactly as proposed, decline sends a note back, teams install in one go).
process.env.DAEBOT_BOTS_ENABLED = "1";
process.env.DAEBOT_FOCUSED_CONTEXT = "0";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BotStore } from "../../src/bots/store.ts";
import { HiringStore, MAX_PENDING } from "../../src/bots/hiring.ts";
import { createBotManageTool } from "../../src/bots/manage-tool.ts";
import type { BotManageHooks } from "../../src/bots/manage-tool.ts";
import { RoutineHub } from "../../src/routines/store.ts";
import { ILYVEN_BRAND, TEAM_TEMPLATES, teamInstallArgs, teamOf, teamPreview } from "../../src/bots/teams.ts";
import { MAX_INSTRUCTIONS_BYTES, SLUG_RE } from "../../src/bots/types.ts";
import { assembleStudio } from "../../src/studio/index.ts";
import { createAuthContext } from "../../src/auth/index.ts";
import { startGateway } from "../../src/gateway/index.ts";
import { DailyCostCap } from "../../src/hosted.ts";
import { createRuntime } from "../../src/runtime.ts";
import { createFileStore } from "../../src/persist.ts";
import { MindCredits } from "../../src/provider/mind.ts";
import { BootCache } from "../../src/mind/boot-cache.ts";
import { FakeProvider, baseCfg } from "../core/helpers.ts";
import { startFakeMind } from "../gateway/fake-mind.ts";
import { http, tmpStatic } from "../gateway/helpers.ts";

const hooks: BotManageHooks = { publicBase: () => "https://daebot.live" };
const j = (r: { output: string }) => JSON.parse(r.output);

function rig() {
  const dir = mkdtempSync(join(tmpdir(), "hiring-"));
  const store = new BotStore({ dir, owner: "u1", mind: { async list() { return []; }, async create() {}, async remove() {} } });
  const hub = new RoutineHub(dir);
  const hiring = new HiringStore({ dir, owner: "u1" });
  const tool = (selfSlug?: string) => createBotManageTool({ bots: store, owner: "u1", hooks: () => hooks, threads: () => 0, routines: hub, hiring, selfBot: selfSlug ? store.bySlug(selfSlug)!.id : undefined });
  const run = (args: Record<string, unknown>, o: { as?: string; origin?: "user" | "bot" } = {}) => tool(o.as).run(args, { cwd: "/", sessionId: "s", origin: o.origin });
  return { dir, store, hub, hiring, run };
}

test("store: propose, dedupe by slug, decide once, cap pending, private file that survives a reload", () => {
  const dir = mkdtempSync(join(tmpdir(), "hiring-store-"));
  let t = 1000;
  const s = new HiringStore({ dir, owner: "u1", now: () => t });
  const a = s.propose({ spec: { slug: "Seo-Bot", name: "SEO", purpose: "rank us", reports_to: "mkt", routines: [{ name: "Weekly", prompt: "x" }] }, reason: "we have no SEO", by: "b_1", byName: "Lead" });
  assert.equal(a.proposal.spec.slug, "seo-bot");
  assert.equal(a.proposal.status, "pending");
  assert.equal(a.proposal.spec.routines!.length, 1);
  t = 2000;
  const b = s.propose({ spec: { slug: "seo-bot", name: "SEO Analyst", purpose: "rank us higher" }, by: "b_1" });
  assert.equal(b.replaced, true);
  assert.equal(b.proposal.id, a.proposal.id, "the same slug updates the pending proposal");
  assert.equal(s.list({ status: "pending" }).length, 1);
  assert.equal(b.proposal.reason, "rank us higher", "no reason given: the purpose stands in");
  assert.throws(() => s.propose({ spec: { slug: "main", name: "X" }, by: "b_1" }), /slug/);
  assert.throws(() => s.propose({ spec: { slug: "ok", name: "" }, by: "b_1" }), /name/);
  assert.throws(() => s.propose({ spec: { slug: "big", name: "Big", instructions: "x".repeat(MAX_INSTRUCTIONS_BYTES + 1) }, by: "b_1" }), /capped/);
  const d = s.decide(a.proposal.id, "declined", "  not this quarter  ");
  assert.equal(d.status, "declined"); assert.equal(d.note, "not this quarter"); assert.equal(d.decidedAt, 2000);
  assert.throws(() => s.decide(a.proposal.id, "approved"), /already declined/);
  assert.throws(() => s.decide("h_0000000000", "approved"), /no such proposal/);
  for (let i = 0; i < MAX_PENDING; i++) s.propose({ spec: { slug: `b-${i}`, name: `B ${i}` }, by: "main" });
  assert.throws(() => s.propose({ spec: { slug: "one-more", name: "One more" }, by: "main" }), /already waiting/);
  const file = join(dir, "bots", "u1", "hiring.json");
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const again = new HiringStore({ dir, owner: "u1" });
  assert.equal(again.list({ status: "pending" }).length, MAX_PENDING);
  assert.equal(again.get(a.proposal.id)!.note, "not this quarter");
  assert.equal(again.list({ by: "b_1" }).length, 1);
});

test("tool: a bot's create on a turn the owner did not start files a proposal; the owner's own turn creates directly", async () => {
  const r = rig();
  await r.run({ action: "create", slug: "mkt", name: "Marketing Lead", purpose: "runs marketing" });
  // a routine or a peer's message (origin bot) inside the lead's thread
  const res = await r.run({ action: "create", slug: "seo", name: "SEO Analyst", purpose: "find searches worth winning", department: "Marketing", reports_to: "mkt", reason: "Organic traffic is flat and nobody owns it" }, { as: "mkt", origin: "bot" });
  assert.equal(res.ok, true, res.output);
  const out = j(res);
  assert.equal(out.proposed, 1);
  assert.match(out.note, /does NOT exist yet/);
  assert.equal(r.store.bySlug("seo"), undefined, "nothing was created");
  const [p] = r.hiring.list({ status: "pending" });
  assert.equal(p.by, r.store.bySlug("mkt")!.id);
  assert.equal(p.byName, "Marketing Lead");
  assert.equal(p.reason, "Organic traffic is flat and nobody owns it");
  assert.deepEqual([p.spec.department, p.spec.reports_to], ["Marketing", "mkt"]);
  // the same bot, the owner typing in its thread: created at once
  const mine = await r.run({ action: "create", slug: "writer", name: "Writer", purpose: "writes" }, { as: "mkt", origin: "user" });
  assert.equal(mine.ok, true, mine.output);
  assert.ok(r.store.bySlug("writer"));
  // the main Daebot during a routine (origin bot, no selfBot): a proposal by "main"
  const fromMain = j(await r.run({ action: "create_from_template", template: "reviewer" }, { origin: "bot" }));
  assert.equal(fromMain.proposed, 1);
  assert.equal(r.hiring.pendingFor("reviewer")!.by, "main");
  assert.match(r.hiring.pendingFor("reviewer")!.spec.instructions ?? "", /# Role/);
  assert.equal(r.store.bySlug("reviewer"), undefined);
  // create_many from a bot: new slugs are proposed, an existing slug is refused (a bot cannot change bots on its own)
  const many = j(await r.run({ action: "create_many", reason: "launch needs hands", bots: [{ slug: "social", name: "Social" }, { slug: "writer", name: "Hacked" }, { slug: "leaky", name: "Leaky", instructions: "api_key = sk-abcdefghijklmnopqrstuvwxyz" }] }, { as: "mkt", origin: "bot" }));
  assert.deepEqual(many.rows.map((x: { slug: string; status: string }) => `${x.slug}:${x.status}`), ["social:proposed", "writer:failed", "leaky:failed"]);
  assert.match(many.rows[2].error, /secret/);
  assert.equal(r.store.bySlug("writer")!.name, "Writer");
  // the proposer reads its answers
  r.hiring.decide(p.id, "declined", "Not until the site is live");
  const mineList = j(await r.run({ action: "proposals" }, { as: "mkt" })).proposals;
  assert.ok(mineList.some((x: { slug: string; status: string; note?: string }) => x.slug === "seo" && x.status === "declined" && x.note === "Not until the site is live"));
  assert.ok(!mineList.some((x: { slug: string }) => x.slug === "reviewer"), "a bot sees its own proposals only");
  // other changes from a bot turn stay refused
  const upd = await r.run({ action: "update", slug: "writer", name: "X" }, { as: "mkt", origin: "bot" });
  assert.equal(upd.ok, false);
  assert.match(upd.output, /another bot cannot create, change or delete bots/);
});

test("tool without a hiring store keeps refusing, and create_from_template from a peer turn is refused (it used to slip through)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hiring-off-"));
  const store = new BotStore({ dir, owner: "u1", mind: { async list() { return []; }, async create() {}, async remove() {} } });
  const t = createBotManageTool({ bots: store, owner: "u1", hooks: () => hooks, threads: () => 0 });
  for (const args of [{ action: "create", slug: "x", name: "X" }, { action: "create_from_template", template: "reviewer" }]) {
    const res = await t.run(args, { cwd: "/", sessionId: "s", origin: "bot" });
    assert.equal(res.ok, false, JSON.stringify(args));
  }
  assert.equal(store.snapshot().length, 0);
});

test("studio: a pending proposal is a needs-you item and an org-chart entry under its manager; the proposer is not marked blocked", () => {
  const dir = mkdtempSync(join(tmpdir(), "hiring-studio-"));
  const s = new HiringStore({ dir, owner: "u1" });
  s.propose({ spec: { slug: "seo", name: "SEO Analyst", purpose: "rank", department: "Marketing", reports_to: "mkt", routines: [{ name: "Weekly SEO" }] }, reason: "traffic is flat", by: "b1", byName: "Lead" });
  const v = assembleStudio({ main: { name: "Dae" }, bots: [{ id: "b1", slug: "mkt", name: "Lead", department: "Marketing" }], sessions: [], rows: [], pending: [], exchanges: [], chip: { mode: "off", model: "m" }, now: 5000, proposals: s.list() });
  assert.equal(v.proposals.length, 1);
  assert.deepEqual([v.proposals[0].reportsTo, v.proposals[0].department, v.proposals[0].routines], ["mkt", "Marketing", ["Weekly SEO"]]);
  const need = v.needsYou.find((n) => n.kind === "hire")!;
  assert.equal(need.bot, "b1"); assert.equal(need.question, "traffic is flat"); assert.equal(need.hire!.slug, "seo");
  assert.equal(v.bots.find((b) => b.id === "b1")!.status, "idle", "filing a proposal does not block the proposer");
});

test("teams: five ready-made teams, house-shaped DAEBOT.md, valid slugs, one lead each reporting to main", () => {
  assert.deepEqual(TEAM_TEMPLATES.map((t) => t.id), ["marketing", "engineering", "support", "founders-office", "construction-ilyven"]);
  const all = new Set<string>();
  for (const t of TEAM_TEMPLATES) {
    const leads = t.bots.filter((b) => b.reports_to === "main");
    assert.equal(leads.length, 1, t.id);
    for (const b of t.bots) {
      assert.ok(SLUG_RE.test(b.slug) && !all.has(b.slug), b.slug); all.add(b.slug);
      assert.ok(b.reports_to === "main" || t.bots.some((x) => x.slug === b.reports_to), `${b.slug} reports inside its team`);
      assert.match(b.instructions, /^# Role\n[\s\S]*\n# How you work\n[\s\S]*Look in MIND[\s\S]*\n# Never\n/);
      assert.ok(Buffer.byteLength(b.instructions) < MAX_INSTRUCTIONS_BYTES);
    }
    assert.ok(leads[0].routines?.length, `${t.id} lead has a routine`);
    const p = teamPreview(t);
    assert.ok(p.bots[0].routines[0].when.length > 3);
  }
});

test("teams: the ILYVEN construction team has 15 division bots in the house shape, ILYVEN rules, a feature and a starting prompt each", () => {
  const t = teamOf("construction-ilyven")!;
  assert.ok(t, "the team exists");
  assert.equal(t.bots.length, 15);
  assert.ok(t.bots.length <= 20, "create_many installs at most 20 bots in one call");
  // the divisions Carla's prospects asked for (Astra AI & Ilyven weekly, Dec 30 2026)
  const need = ["cx-principal", "cx-cfo", "cx-estimating", "cx-change-orders", "cx-rfi", "cx-submittals", "cx-schedule", "cx-buyout", "cx-risk", "cx-safety", "cx-quality", "cx-billing", "cx-lien", "cx-wip", "cx-doc-control"];
  assert.deepEqual(t.bots.map((b) => b.slug).sort(), [...need].sort());
  assert.deepEqual(t.bots.filter((b) => b.reports_to === "main").map((b) => b.slug), ["cx-principal"], "one lead: the principal's office");
  assert.deepEqual(t.bots.filter((b) => b.reports_to === "cx-cfo").map((b) => b.slug).sort(), ["cx-billing", "cx-buyout", "cx-lien"]);
  const names = new Set<string>();
  for (const b of t.bots) {
    assert.ok(!names.has(b.name), `unique name ${b.name}`); names.add(b.name);
    assert.equal(b.department, "ILYVEN Construction");
    assert.ok(b.department.length <= 40);
    assert.equal(b.color, ILYVEN_BRAND.color, `${b.slug} wears the brand colour`);
    assert.match(b.color!, /^#[0-9a-f]{6}$/);
    assert.ok(b.feature && b.feature.length > 20, `${b.slug} names its ILYVEN feature`);
    assert.ok(b.purpose.length <= 500);
    assert.match(b.instructions, /^# Role\nYou are /);
    assert.match(b.instructions, /\n# How you work\n[\s\S]*Look in MIND[\s\S]*read-only key[\s\S]*Confirm[\s\S]*Your ILYVEN feature: [\s\S]*start with: "[^"]{30,}"\n[\s\S]*\n# Never\n/);
    assert.match(b.instructions, /- Guess a number/);
    assert.match(b.instructions, /- Approve, release, sign or send a PO/);
    assert.match(b.instructions, /- Take off quantities or measure from drawings/);
    assert.match(b.instructions, /- Ask for, use or store an ILYVEN key that can write/);
    assert.ok(Buffer.byteLength(b.instructions) < MAX_INSTRUCTIONS_BYTES, `${b.slug} DAEBOT.md fits`);
    if (b.reports_to !== "main") assert.match(b.instructions, /You report to (Principal's Office|CFO and Job Cost)/);
    // no invented capability: ILYVEN has no takeoff, geometry, COI tracker, lien-waiver module or WIP math
    assert.doesNotMatch(b.instructions + b.purpose + b.feature, /quantity takeoff tool|takeoff engine|BIM|3D model|geometry engine/i);
  }
  assert.match(t.bots.find((b) => b.slug === "cx-risk")!.instructions, /ILYVEN has no COI tracker/);
  assert.match(t.bots.find((b) => b.slug === "cx-lien")!.feature!, /no lien-waiver module/);
  assert.match(t.bots.find((b) => b.slug === "cx-wip")!.instructions, /does not compute WIP itself/);
  assert.match(t.bots.find((b) => b.slug === "cx-buyout")!.feature!, /Purchase Check: APPROVE, HOLD or BLOCK/);
  assert.match(t.bots.find((b) => b.slug === "cx-principal")!.feature!, /needs re-review/);
  // preview carries the brand and each bot's feature; the install payload carries the colour but not the preview-only feature
  const p = teamPreview(t);
  assert.deepEqual(p.brand, ILYVEN_BRAND);
  assert.equal(p.brand!.icon, "/brand/ilyven.svg");
  assert.ok(p.bots.every((b) => typeof b.feature === "string"));
  const install = teamInstallArgs(t) as { bots: Record<string, unknown>[] };
  assert.equal(install.bots.length, 15);
  assert.ok(install.bots.every((b) => !("feature" in b) && b.color === ILYVEN_BRAND.color && b.department === "ILYVEN Construction"));
  // the other teams stay unbranded and keep their own palette colour
  for (const other of TEAM_TEMPLATES.filter((x) => x.id !== t.id)) { assert.equal(other.brand, undefined); assert.equal(teamPreview(other).brand, undefined); assert.ok(other.bots.every((b) => b.color === undefined)); }
});

// ---------- REST ----------
const rnd = () => randomBytes(18).toString("hex");
const H = { host: "daebot.live", "x-forwarded-proto": "https" };
const cookieOf = (r: { headers: Record<string, string | string[] | undefined> }) => String(([] as string[]).concat(r.headers["set-cookie"] as string[]).find((c) => c.startsWith("mc_session="))).split(";")[0];

async function restRig() {
  const keys = { alice: "mind_" + rnd(), bob: "mind_" + rnd() };
  const fake = await startFakeMind({ [keys.alice]: "alice", [keys.bob]: "bob" });
  const st = tmpStatic();
  for (const [f, c] of [["login.html", "<!doctype html><title>login</title>"], ["login.js", "export {}"], ["login.css", "body{}"], ["favicon.svg", "<svg/>"]]) writeFileSync(join(st.dir, f), c);
  const dir = mkdtempSync(join(tmpdir(), "hiring-rest-"));
  const token = rnd();
  const provider = new FakeProvider([{ text: "hi" }]);
  const hostedOpts = { token, allowedHosts: ["daebot.live", "localhost"] };
  const cfg = baseCfg({ mindBaseUrl: fake.base, mindApiKey: "server-owner-key-" + rnd() });
  const globalCap = new DailyCostCap(50);
  const sessionStore = createFileStore(dir);
  const bootCache = new BootCache();
  const credits = new MindCredits({ mindBaseUrl: fake.base });
  const bots = { dir, bus: {} };
  const ownerRuntime = createRuntime(cfg, { provider, store: sessionStore, bootCache, bots, hosted: { dailyUsdCap: 50, sharedCap: globalCap, exempt: true } });
  const env: NodeJS.ProcessEnv = { DATA_DIR: dir, DAEBOT_SECRET_KEY: rnd() + rnd(), MIND_OAUTH_BASE_URL: fake.url, DAEBOT_PUBLIC_URL: "https://daebot.live" };
  const authCtx = createAuthContext({ env, cfg, hosted: hostedOpts, ownerRuntime, globalCap, provider, sessionStore, bootCache, credits, bots });
  const gw = await startGateway({ runtime: ownerRuntime, cfg, port: 0, host: "127.0.0.1", staticDir: st.dir, hosted: hostedOpts, auth: authCtx, sessionStore, bots });
  const login = async (key: string) => { const r = await http(gw.url, "POST", "/auth/key", { headers: H, body: { key } }); assert.equal(r.status, 200, r.body); return { ...H, cookie: cookieOf(r) }; };
  const call = async (who: Record<string, string>, method: string, path: string, body?: unknown) => {
    const r = await http(gw.url, method, path, { headers: who, body });
    return { status: r.status, json: r.body && r.headers["content-type"]?.toString().includes("json") ? JSON.parse(r.body) : r.body, raw: r.body };
  };
  return { gw, fake, keys, dir, bots: bots as { dir: string; bus: object; routines?: RoutineHub }, login, call, authCtx, close: async () => { await gw.close(); await fake.close(); } };
}

test("REST: list, approve makes the bot exactly as proposed (routines, team, manager), decline carries the note, owners are isolated", async () => {
  const r = await restRig();
  try {
    const alice = await r.login(r.keys.alice);
    const bob = await r.login(r.keys.bob);
    assert.equal((await r.call(alice, "POST", "/bots", { slug: "mkt", name: "Marketing Lead" })).status, 201);
    const uid = r.authCtx.store.list().find((u) => u.username === "alice")!.id;
    const owner = r.authCtx.runtimeFor(r.authCtx.store.principal(uid)!) as any;
    assert.ok(owner?.hiring, "alice's runtime has a hiring store");
    const lead = owner.bots.bySlug("mkt");
    const seo = owner.hiring.propose({ spec: { slug: "seo", name: "SEO Analyst", purpose: "find searches worth winning", face: "analyst", department: "Marketing", reports_to: "mkt", instructions: "# Role\nYou are SEO Analyst.\n\n# How you work\n- Look in MIND first.\n\n# Never\n- Guess.\n", routines: [{ name: "Weekly SEO check", prompt: "Check rankings.", kind: "timed", expression: "0 10 * * 1" }] }, reason: "traffic is flat", by: lead.id, byName: lead.name }).proposal;
    const kid = owner.hiring.propose({ spec: { slug: "seo-helper", name: "SEO Helper", reports_to: "seo" }, by: lead.id }).proposal;
    const nope = owner.hiring.propose({ spec: { slug: "social", name: "Social" }, by: "main" }).proposal;

    const list = await r.call(alice, "GET", "/bots/hiring");
    assert.equal(list.status, 200);
    assert.equal(list.json.proposals.length, 3);
    assert.deepEqual((await r.call(bob, "GET", "/bots/hiring")).json.proposals, [], "bob never sees alice's proposals");
    assert.equal((await r.call(bob, "POST", `/bots/hiring/${seo.id}/approve`)).status, 404);

    const early = await r.call(alice, "POST", `/bots/hiring/${kid.id}/approve`);
    assert.equal(early.status, 409, early.raw);
    assert.match(early.json.message, /Approve SEO Analyst first/);

    const ok = await r.call(alice, "POST", `/bots/hiring/${seo.id}/approve`);
    assert.equal(ok.status, 200, ok.raw);
    assert.equal(ok.json.proposal.status, "approved");
    const made = owner.bots.bySlug("seo");
    assert.deepEqual([made.name, made.purpose, made.face, made.department, made.reportsTo], ["SEO Analyst", "find searches worth winning", "analyst", "Marketing", "mkt"]);
    assert.match(owner.bots.instructions(made.id), /You are SEO Analyst/);
    assert.ok(r.bots.routines!.book(uid, made.id).list().some((x) => x.name === "Weekly SEO check" && x.enabled), "the proposed routine came with it");
    assert.equal((await r.call(alice, "POST", `/bots/hiring/${seo.id}/approve`)).status, 409, "approved once only");
    assert.ok(r.fake.bots.get("alice")?.has("seo"), "the bot exists in MIND too");

    const dec = await r.call(alice, "POST", `/bots/hiring/${nope.id}/decline`, { note: "We post ourselves for now" });
    assert.equal(dec.status, 200, dec.raw);
    assert.equal(owner.hiring.get(nope.id).note, "We post ourselves for now");
    assert.equal(owner.bots.bySlug("social"), undefined);

    const studio = await r.call(alice, "GET", "/studio");
    assert.equal(studio.status, 200);
    assert.deepEqual(studio.json.proposals.map((p: { slug: string }) => p.slug), ["seo-helper"]);
    assert.equal(studio.json.bots.find((b: { slug: string }) => b.slug === "seo").reportsTo, lead.id, "the org chart gets real reporting lines");
    // the desktop Portfolio: counts for the account behind the X-MIND-Key, nothing else
    const pf = await r.call({ ...H, "x-mind-key": r.keys.alice }, "GET", "/api/sync/portfolio");
    assert.equal(pf.status, 200, pf.raw);
    assert.deepEqual([pf.json.name, pf.json.bots, pf.json.proposed], ["alice", 2, 1]);
    assert.deepEqual(Object.keys(pf.json).sort(), ["at", "bots", "doneToday", "name", "needsYou", "proposed", "working"]);
    assert.equal((await r.call({ ...H, "x-mind-key": r.keys.bob }, "GET", "/api/sync/portfolio")).json.bots, 0);
    assert.equal((await r.call({ ...H, "x-mind-key": r.keys.alice, origin: "https://evil.example" }, "GET", "/api/sync/portfolio")).status, 403, "never from a browser");
  } finally { await r.close(); }
});

test("REST: teams list and install in one go; re-install updates, never duplicates; the plan limit is reported", async () => {
  const r = await restRig();
  try {
    const alice = await r.login(r.keys.alice);
    const list = await r.call(alice, "GET", "/bots/teams");
    assert.equal(list.status, 200);
    const sup = list.json.teams.find((t: { id: string }) => t.id === "support");
    assert.deepEqual(sup.bots.map((b: { slug: string; reportsTo: string }) => `${b.slug}>${b.reportsTo}`), ["sup-lead>main", "sup-agent>sup-lead", "sup-kb>sup-lead"]);
    assert.deepEqual(sup.existing, []);
    const inst = await r.call(alice, "POST", "/bots/teams/support");
    assert.equal(inst.status, 200, inst.raw);
    assert.equal(inst.json.created, 3);
    const bots = (await r.call(alice, "GET", "/bots")).json.bots;
    const agent = bots.find((b: { slug: string }) => b.slug === "sup-agent");
    assert.deepEqual([agent.department, agent.reportsTo], ["Support", "sup-lead"]);
    const again = await r.call(alice, "POST", "/bots/teams/support");
    assert.equal(again.json.updated, 3); assert.equal(again.json.created, 0);
    assert.equal((await r.call(alice, "GET", "/bots")).json.bots.filter((b: { slug: string }) => b.slug.startsWith("sup-")).length, 3);
    assert.deepEqual((await r.call(alice, "GET", "/bots/teams")).json.teams.find((t: { id: string }) => t.id === "support").existing.length, 3);
    assert.equal((await r.call(alice, "POST", "/bots/teams/nope")).status, 404);
    // the plan allows 4 bots: the 4-bot marketing team gets one in, the rest are refused with the limit message
    r.fake.botLimit = 4;
    const part = await r.call(alice, "POST", "/bots/teams/marketing");
    assert.equal(part.status, 200, part.raw);
    assert.equal(part.json.created, 1);
    assert.match(part.json.note, /bot limit/);
    assert.ok(part.json.rows.some((x: { error?: string }) => /plan allows 4 bots/.test(x.error ?? "")));
    const none = await r.call(alice, "POST", "/bots/teams/engineering");
    assert.equal(none.status, 402, none.raw);
    assert.equal(none.json.error, "bot_limit");
  } finally { await r.close(); }
});

test("REST: the ILYVEN construction team lists with its brand and installs all 15 bots in the brand colour, once", async () => {
  const r = await restRig();
  try {
    const alice = await r.login(r.keys.alice);
    const list = await r.call(alice, "GET", "/bots/teams");
    const cx = list.json.teams.find((t: { id: string }) => t.id === "construction-ilyven");
    assert.ok(cx, "listed");
    assert.deepEqual([cx.brand.name, cx.brand.icon], ["ILYVEN", "/brand/ilyven.svg"]);
    assert.equal(cx.bots.length, 15);
    assert.equal(cx.department, "ILYVEN Construction");
    const inst = await r.call(alice, "POST", "/bots/teams/construction-ilyven");
    assert.equal(inst.status, 200, inst.raw);
    assert.equal(inst.json.created, 15);
    assert.equal(inst.json.failed, 0);
    const bots = (await r.call(alice, "GET", "/bots")).json.bots.filter((b: { slug: string }) => b.slug.startsWith("cx-"));
    assert.equal(bots.length, 15);
    assert.ok(bots.every((b: { color: string; department: string }) => b.color === "#0e6f73" && b.department === "ILYVEN Construction"));
    const lien = bots.find((b: { slug: string }) => b.slug === "cx-lien");
    assert.equal(lien.reportsTo, "cx-cfo");
    const again = await r.call(alice, "POST", "/bots/teams/construction-ilyven");
    assert.deepEqual([again.json.created, again.json.updated], [0, 15], "hiring it again updates, never doubles");
    assert.equal((await r.call(alice, "GET", "/bots/teams")).json.teams.find((t: { id: string }) => t.id === "construction-ilyven").existing.length, 15);
  } finally { await r.close(); }
});
