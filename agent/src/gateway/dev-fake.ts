// Dev server: the real gateway + web UI over a scripted fake Runtime (no models, no MIND).
//   node src/gateway/dev-fake.ts            (PORT=7788 by default, HOST=127.0.0.1)
import { join } from "node:path";
import { daebotHome } from "../home.ts";
import { HistoryRecorder } from "../events.ts";
import type { AgentEvent, AgentSession, HistoryEvent, PhotoRef, Runtime, Violation } from "../types.ts";
import { PhotoStore } from "../photos.ts";
import { createServer, request as httpRequest } from "node:http";
import { startGateway } from "./index.ts";
import { createBotsFake } from "./dev-fake-bots.ts";
import { fakeMindWork } from "./dev-fake-mindwork.ts";
import { WorkflowHub } from "../workflows/store.ts";
import { WorkflowService, CAPS } from "../workflows/service.ts";
import { mymindFixture, studioFixture, teamFixture, seedPeople, seedGoals, exchangeFixture, fakeMindRest, activityFixture, spendCapsFixture, auditFixture, seedOutside, layoutBots } from "./dev-fake-studio.ts";
import type { FixtureReview, StudioExtras } from "./dev-fake-studio.ts";
import { StudioStore } from "../studio/store.ts";
import { shapeBrain } from "../studio/brain.ts";
import { StudioBuilder } from "../studio/builder.ts";
import { AuditLog } from "../studio/audit.ts";
import { OutsideDesks } from "../studio/outside.ts";
import { PermissionService } from "../permissions/index.ts";
import type { SessionPermMode } from "../permissions/index.ts";
import { mkdtempSync } from "node:fs";
/** The dev review state, for the front server's fixture-only routes (the Today room hiding a conversation). */
let devReview: FixtureReview | undefined;
import { tmpdir } from "node:os";

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new Error("aborted"));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(t); reject(new Error("aborted")); }, { once: true });
  });

const MANY_HISTORY: HistoryEvent[] = [
  { type: "user", text: "Run many actions" },
  ...Array.from({ length: 15 }, (_, i): HistoryEvent[] => [
    { type: "toolStart", receiptId: `m${i + 1}`, tool: `action_${i + 1}`, args: { step: i + 1 } },
    { type: "toolEnd", receiptId: `m${i + 1}`, tool: `action_${i + 1}`, ok: true, preview: `result ${i + 1}` },
  ]).flat(),
  { type: "text", delta: "Ran 15 actions." },
  { type: "done", finalText: "" },
];

const SEED_HISTORY: HistoryEvent[] = [
  { type: "user", text: "Triage the new TCPA claims in the queue" },
  { type: "text", delta: "Checking MIND before I answer.\n\n" },
  { type: "toolStart", receiptId: "c1", tool: "mind_query", args: { query: "open TCPA claims" } },
  { type: "toolEnd", receiptId: "c1", tool: "mind_query", ok: true, preview: "3 open claims: two call-time violations, one revoked-consent." },
  { type: "text", delta: "Draft: all three are filed.\n" },
  { type: "retract", reason: "Draft claims 'filed' without a SURFACE receipt." },
  { type: "gate", verdict: { gate: "receipt", action: "block", reason: "Draft claims 'filed' without a SURFACE receipt." }, enforced: true },
  { type: "text", delta: "MIND shows **3 open claims**: two call-time violations, one revoked-consent. None filed yet." },
  { type: "usage", usage: { promptTokens: 2100, completionTokens: 180, costUsd: 0.0031 }, totalCostUsd: 0.0031, model: "qwen/qwen3.8-flash" },
  { type: "done", finalText: "" },
];

export function createFakeRuntime(opts: { speed?: number; extras?: () => StudioExtras } = {}): Runtime {
  const speed = opts.speed ?? 1;
  const sessions = new Map<string, { id: string; surface: string; title: string; updatedAt: number; permMode?: string }>();
  // Permissions (modes, waiver, per-chat mode) are real; only the model is fake.
  const permissions = new PermissionService({ dir: mkdtempSync(join(tmpdir(), "dev-fake-perms-")), owner: "owner" });
  // Photos are real too (validation, storage, the GET route); only the vision read below is scripted.
  const photos = new PhotoStore({ dir: mkdtempSync(join(tmpdir(), "dev-fake-photos-")), owner: "owner" });
  // Studio 7 people: a real store in a temp dir, seeded with three teammates.
  const studioStore = new StudioStore({ dir: mkdtempSync(join(tmpdir(), "dev-fake-studio-")), owner: "owner" });
  seedPeople(studioStore);
  // The office layout is real too (Edit office writes it through the same builder), and the Audit room reads a real log seeded with a day of rows.
  const builder = new StudioBuilder({ store: studioStore, bots: async () => layoutBots() });
  const audit = new AuditLog({ dir: mkdtempSync(join(tmpdir(), "dev-fake-audit-")), owner: "owner" });
  audit.append(auditFixture());
  seedGoals(studioStore);
  const review: FixtureReview = { accepted: new Set(), reopened: new Set(), done: new Set(), trashed: new Set(), hidden: new Set() };
  devReview = review;
  const recorders = new Map<string, HistoryRecorder>();
  const recorderFor = (id: string) => { let r = recorders.get(id); if (!r) recorders.set(id, (r = new HistoryRecorder())); return r; };
  let n = 0;
  let calls = 0;

  function make(id: string, surface: string): AgentSession {
    const violations: Violation[] = [
      { at: Date.now() - 90_000, sessionId: id, gate: "receipt", action: "block", enforced: false, reason: "Claim 'it is deployed' has no SURFACE✓ receipt from this turn; open the live page first." },
    ];
    let userMsgs = 0;
    let total = 0;
    return {
      id, surface,
      violations: () => violations.slice(),
      close: async () => {},
      setPermMode(m?: SessionPermMode) { const meta = sessions.get(id); if (!meta) return; if (m === "bypass" && !permissions.waiverAccepted()) return; if (m) meta.permMode = m; else delete meta.permMode; },
      async *send(msg: string, o?: { signal?: AbortSignal; photos?: PhotoRef[] }): AsyncIterable<AgentEvent> {
        const rec = recorderFor(id);
        rec.user(msg, o?.photos);
        for await (const ev of script(msg, o)) { rec.push(ev); yield ev; }
      },
    };
    async function* script(msg: string, o?: { signal?: AbortSignal; photos?: PhotoRef[] }): AsyncGenerator<AgentEvent> {
      {
        const signal = o?.signal;
        userMsgs++;
        const wait = (ms: number) => sleep(ms * speed, signal);
        const words = (s: string) => s.split(/(?<=\s)/);
        const wantsEmail = /email|confirm/i.test(msg);
        let final = "";
        const say = async function* (s: string): AsyncGenerator<AgentEvent> {
          for (const w of words(s)) { final += w; yield { type: "text", delta: w }; await wait(22); }
        };
        const tool = async function* (name: string, args: Record<string, unknown>, ok: boolean, preview: string): AsyncGenerator<AgentEvent> {
          const receiptId = `c${++calls}`;
          yield { type: "toolStart", receiptId, tool: name, args };
          await wait(650);
          yield { type: "toolEnd", receiptId, tool: name, ok, preview };
        };
        try {
          if (o?.photos?.length) {
            // A message with photos: the scripted model calls view_photo, then answers from what it returned.
            const ids = o.photos.map((p) => p.id).join(",");
            yield* say("Reading the photo.\n\n");
            yield* tool("view_photo", { photo: ids, question: msg.trim() || "Read everything on the photo exactly." }, true, "Roof estimate, 3 line items. Total: $5,211.50");
            yield* say(`SURFACE✓ #c${calls} looked at the photo -> estimate total\nThe total printed on the estimate is **$5,211.50**.`);
            total += 0.0001;
            yield { type: "usage", usage: { promptTokens: 284, completionTokens: 60, costUsd: 0.0001 }, totalCostUsd: total, model: "anthropic/claude-haiku-5.5" };
            yield { type: "done", finalText: final };
            return;
          }
          if (/\bapp\b/i.test(msg) && /canvas|build/i.test(msg)) {
            // Dev/verification script: a multi-file app on the canvas (kind app: the gateway serves its files under one ticket), with an ES
            // module import (js/app.js imports js/calc.js) and a second page (about.html) linked both ways.
            yield* say("Building the app.\n\n");
            yield* tool("canvas_show", { title: "Tip calculator", kind: "app", id: "tip-calc", files: [
              { path: "index.html", content: "<!doctype html><html><head><meta name=viewport content='width=device-width'><link rel=\"stylesheet\" href=\"style.css\"></head><body><main><h1>Tip calculator</h1><label>Bill <input id=bill type=number value=84></label><label>Tip % <input id=pct type=number value=20></label><p id=out></p><a id=about href=\"about.html\">How it works</a></main><script type=\"module\" src=\"js/app.js\"></script></body></html>" },
              { path: "about.html", content: "<!doctype html><html><head><meta name=viewport content='width=device-width'><link rel=\"stylesheet\" href=\"style.css\"></head><body><main><h1>How it works</h1><p id=how>Tip is the bill times the percent. The math lives in js/calc.js.</p><a id=back href=\"index.html\">Back to the calculator</a></main></body></html>" },
              { path: "js/calc.js", content: "export const tip = (bill, pct) => bill * pct / 100;\nexport const money = (n) => '$' + n.toFixed(2);" },
              { path: "style.css", content: "body{font-family:system-ui;margin:0;display:grid;place-items:center;min-height:100vh;background:#fbf6ee;color:#141211}main{padding:28px;border-radius:16px;background:#fff;box-shadow:0 10px 30px -12px #0003;display:grid;gap:12px;min-width:260px}h1{margin:0;color:#dc3030}input{margin-left:8px;width:90px}#out{font-size:22px;font-weight:700}@media (prefers-color-scheme:dark){body{background:#0c0b0a;color:#f6ead8}main{background:#171513}}" },
              { path: "js/app.js", content: "import { tip, money } from './calc.js';\nconst bill = document.getElementById('bill'), pct = document.getElementById('pct'), out = document.getElementById('out');\nconst f=()=>{const b=+bill.value,p=+pct.value,t=tip(b,p);out.textContent='Tip '+money(t)+' \u00b7 Total '+money(b+t)};bill.oninput=pct.oninput=f;f();" },
            ] }, true, "Shown on the canvas");
            yield* say("It's on the canvas. Save it to MIND to keep the code in a repo.");
            yield { type: "done", finalText: final };
            return;
          }
          if (/\bplan\b/i.test(msg) && /canvas/i.test(msg)) {
            // Dev/verification script: a costed plan as a markdown canvas (its pipe table is drawn by web/mdtable.js).
            yield* tool("canvas_show", { title: "Linen Lookbook", kind: "markdown", id: "linen-lookbook", content: "# Linen Lookbook\n5 looks · one consistent model\n\n## Plan & cost breakdown\n| # | Step | Model | Cost |\n|---|---|---|--:|\n| 1 | Packshots | Seedream 5.5 | $0.10 |\n| 2 | Face anchor | Nano Banana Pro | $0.17 |\n| 3 | Full-body anchor | Nano Banana Pro | $0.10 |\n| 4 | Location plates | Flux 3 Klein | $0.05 |\n| 5 | Scene builds | Nano Banana Pro | $0.50 |\n\n**Total estimate: ~$0.92**\n\n- Photos of each shirt\n- Model description" }, true, "Shown on the canvas");
            yield* say("The plan is on the canvas: five steps and what each costs.");
            yield { type: "done", finalText: final };
            return;
          }
          if (/canvas/i.test(msg)) {
            // Dev/verification script: Daebot builds a page and shows it on the Workspace canvas (canvas_show).
            yield* say("Building it.\n\n");
            yield* tool("canvas_show", { title: "Q4 pipeline dashboard", kind: "html", id: "q4-pipeline", content: CANVAS_FIXTURE }, true, "Shown on the canvas");
            yield* say("It's on the canvas: the Q4 pipeline with stage totals and the three deals that need you this week.");
            yield { type: "done", finalText: final };
            return;
          }
          if (/many actions/i.test(msg)) {
            // Dev/verification script: a turn with 15 actions, to see the rolodex fold (newest 4 + "See all").
            for (let i = 1; i <= 15; i++) yield* tool(`action_${i}`, { step: i }, true, `result ${i}`);
            yield* say("Ran 15 actions.");
            yield { type: "done", finalText: final };
            return;
          }
          yield* say("Checking MIND before I answer.\n\n");
          yield* tool("mind_query", { query: "What is the current state of the gateway work?" }, true,
            "Gateway: HTTP + WebSocket, token auth, static web UI. Open item: channel webhook adapters.");
          yield* say("MIND says the gateway is in build. Here is the shape of it:\n\n- **Transport:** HTTP, SSE and a hand-written WebSocket\n- **Auth:** bearer token, `0600` file\n- **Surfaces:** terminal, web, desktop\n\n");
          yield { type: "retract", reason: "Draft claims 'shipped' without a SURFACE✓ receipt; verify on the live surface first." };
          yield { type: "gate", verdict: { gate: "receipt", action: "block", reason: "Draft claims 'shipped' without a SURFACE✓ receipt; verify on the live surface first." }, enforced: true };
          yield* tool("bash", { command: "curl -s http://127.0.0.1:7777/health" }, true, '{"ok":true,"name":"daebot-gateway","sessions":1}');
          yield { type: "gate", verdict: { gate: "owner", action: "rewrite", reason: "owner_check added: Astra AI == Astra AI." }, enforced: false };
          yield* tool("read", { path: "/tmp/missing.txt" }, false, "ENOENT: no such file or directory");
          if (wantsEmail) {
            yield* say("I have a draft ready. It reaches a real person, so I need your go.\n");
            yield { type: "confirm", id: `k${userMsgs}`, tool: "send_email", args: { to: "jane@example.com", subject: "Gateway status", body: "Hi Jane, the gateway is live on localhost. Notes attached." }, reason: "Outward action: emails a real third party. Reply 'send it' to approve." };
          } else {
            yield* say("Verified on the live health route: it answers `ok`.\n\n```ts\nconst gw = await startGateway({ runtime, port: 7777 });\nconsole.log(gw.url);\n```\n\nTry a message with the word *email* to see the confirmation card.");
          }
          const cost = 0.0042 + userMsgs * 0.0017;
          total += cost;
          const prompt = 1840 + userMsgs * 220 + 24_000; // the dev fake reports a context fill too, so the composer's auto-compact meter shows
          yield { type: "usage", usage: { promptTokens: prompt, completionTokens: 312, costUsd: cost }, totalCostUsd: total, model: "qwen/qwen3.8-flash", context: { used: prompt, window: 128_000, compactAt: 0.6 } };
          yield { type: "done", finalText: final };
        } catch (e) {
          if (signal?.aborted) return;
          throw e;
        }
      }
    }
  }

  return {
    async openSession(o) {
      const id = o.resumeId ?? `s${++n}-${Math.random().toString(36).slice(2, 7)}`;
      const meta = sessions.get(id) ?? { id, surface: o.surface, title: o.title ?? "New session", updatedAt: Date.now() };
      sessions.set(id, meta);
      return make(id, o.surface);
    },
    // Like the real runtime: a chat opened at page load and never written to stays out of the list (no pile of empty "New session" rows).
    listSessions: () => [...sessions.values()].filter((m) => m.title !== "New session" || recorders.has(m.id)),
    permissions,
    photos,
    // The seeded office (dev-fake-studio.ts): the Studio opens with a real floor on a laptop or a phone, no MIND account needed.
    async studioBrain(q) { return brainFixture(q.mind, q.focus); },
    async studio() { return studioFixture(Date.now(), { review, store: studioStore, extra: opts.extras?.(), layout: await builder.current() }); }, // extras: hires, team installs and proposals (dev-fake-bots.ts)
    // The Deliverables shelf in dev: approve / send back change the fixture (the thread message goes through the normal send path).
    async boardReview(sid, tid, verdict) {
      const key = `${sid}/${tid}`;
      if (!studioFixture(Date.now(), { review }).tasks.some((t) => t.sessionId === sid && t.id === tid)) return "notask";
      if (verdict === "approve") review.accepted.add(key); else { review.reopened.add(key); review.accepted.delete(key); }
      return "ok";
    },
    // The Today room in dev: mark done / trash / restore change the fixture.
    async boardClose(sid, tid, action) {
      const key = `${sid}/${tid}`;
      if (!studioFixture(Date.now(), { review }).tasks.some((t) => t.sessionId === sid && t.id === tid) && !review.done!.has(key) && !review.trashed!.has(key)) return "notask";
      review.done!.delete(key); review.trashed!.delete(key);
      if (action === "done") review.done!.add(key); else if (action === "trash") review.trashed!.add(key);
      return "ok";
    },
    studioGoals(change) {
      if (change && "save" in change) return studioStore.saveGoal(change.save);
      if (change && "remove" in change) return studioStore.removeGoal(change.remove);
      if (change && "link" in change) return studioStore.linkProject(change.link.goal, change.link.project);
      return studioStore.goals();
    },
    studioGoalsWire() { return studioStore.wireGoals(); },
    studioGoalsMerge(rows) { return studioStore.mergeGoals(rows); },
    // The Projects room in dev: a fake MIND with the fixture's three projects and a few to-dos (no account needed).
    // ...and a fake MIND for the Workspace's Maps, Docs and Code tabs (dev-fake-mindwork.ts).
    // Workflows tab: an in-memory workspace over a scripted MIND (the dev fake has no real MIND).
    workflows: new WorkflowService({
      hub: new WorkflowHub({ secretKey: "dev-fake-secret-key-0123456789abcdef" }), owner: "owner", caps: async () => CAPS.standard,
      mind: () => ({
        context: async () => "",
        query: async (q: string, o?: { answer?: boolean }) => (o?.answer ? `Today: 2 meetings (10:00 call with Ann about the contract), 1 email that needs you (Ann: Contract), top task "Ship workflows". (dev fake)` : `MIND (dev fake) found: ${q.slice(0, 80)}`),
        remember: async () => JSON.stringify({ id: "dev-doc-1" }),
        call: async (t: string, a: Record<string, unknown>) => JSON.stringify(
          t === "mind_email" ? { messages: [{ from_name: "Ann", from_email: "ann@example.com", subject: "Contract", preview: "Can you sign by Friday?" }] }
          : t === "mind_life" && a.action === "calendar" ? { events: [{ title: "Call with Ann", start_time: "10:00", end_time: "10:30" }] }
          : t === "mind_life" ? { items: [{ title: "Ship workflows", priority: "high" }] }
          : t === "mind_crm" ? { contacts: [{ name: "Cy Lee", company: "Acme", email: "cy@example.com", stage: "new" }], id: "dev-contact-1" }
          : t === "mind_automate" ? [{ id: "a1", display_name: "Morning AI digest", enabled: true, interval: "daily", last_status: "success", last_run_at: new Date(Date.now() - 6 * 3600e3).toISOString() }]
          : { tool: t, action: a.action, items: [] }),
      }),
    }),
    mindRest: ((work, studio) => (r: Parameters<typeof work>[0]) => work(r) ?? studio(r))(fakeMindWork(), fakeMindRest()) as unknown as Runtime["mindRest"],
    studioAudit(q) { return audit.list(q); },
    async studioEdit(e) { const l = await builder.edit(e); return { islands: l.islands.length, updatedAt: l.updatedAt }; },
    team() { return teamFixture(); },
    studioPeople(change) {
      if (change && "add" in change && change.add) return studioStore.addPerson(change.add);
      if (change && "remove" in change) return studioStore.removePerson(change.remove);
      if (change && "touch" in change) studioStore.touchPerson(change.touch);
      return studioStore.people();
    },
    studioPeopleWire() { return studioStore.wirePeople(); },
    studioPeopleMerge(rows) { return studioStore.mergePeople(rows); },
    studioLive() { return { helpers: [], loops: [], running: 0 } as unknown as ReturnType<NonNullable<Runtime["studioLive"]>>; },
    history(id): HistoryEvent[] | undefined {
      if (id === "seed-claims") return SEED_HISTORY;
      if (id === "seed-many") return MANY_HISTORY;
      return recorders.get(id)?.events();
    },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let extras: () => StudioExtras = () => ({});
  const runtime = createFakeRuntime({ extras: () => extras() });
  // seed one older, non-live session so resume can be tried
  void runtime.openSession({ surface: "web", title: "Earlier: claims triage", resumeId: "seed-claims" }).then((s) => s.close());
  void runtime.openSession({ surface: "web", title: "Earlier: 15 actions", resumeId: "seed-many" }).then((s) => s.close());
  const gw = await startGateway({
    runtime,
    port: 0, // the real gateway sits behind the bots/models fake below (a pass-through proxy), on a private port
    host: "127.0.0.1",
    tokenPath: join(daebotHome(), "dev-fake-token"), // dev-only token, separate from the real gateway token
    outsideDesks: (() => { const b = new OutsideDesks(); seedOutside(b); return b; })(), // a Claude Code desk working now and a quiet Grok desk
  });
  const backendPort = Number(new URL(gw.url).port);
  const fake = createBotsFake({ token: gw.token, backendPort, botLimit: Number(process.env.BOT_LIMIT ?? 3) });
  extras = fake.studioExtras;
  for (const t of fake.seedThreads) void runtime.openSession({ surface: "web", title: t.title, resumeId: t.id }).then((s) => s.close());
  const port = Number(process.env.PORT ?? 7788);
  const host = process.env.HOST ?? "127.0.0.1";
  const front = createServer(async (req, res) => {
    // Dev only: teammates' presence as daebot.live would answer it (this local gateway has no account to ask).
    if ((req.url ?? "").startsWith("/studio/presence") && req.method === "GET") {
      const now = Date.now();
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ presence: { "maya.ortiz": { state: "online", lastSeen: now - 20_000 }, "sam.lee": { state: "away", lastSeen: now - 6 * 60_000 }, "jordan.k": { state: "offline", lastSeen: now - 3 * 3_600_000 } }, source: "dev" }));
      return;
    }
    // Dev only: the desk bubbles (GET /studio/live's activity) and the bots' spend caps as MIND would answer them (no MIND account here).
    if ((req.url ?? "").startsWith("/studio/live") && req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ helpers: [], loops: [], running: 0, activity: activityFixture() }));
      return;
    }
    // Dev only: My MIND as daebot.live answers it for someone who owns a dozen MINDs (this local gateway has no tenant directory).
    if (/^\/studio\/mymind(\?|$)/.test(req.url ?? "") && req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(mymindFixture()));
      return;
    }
    if (/^\/spend-caps(\?|$)/.test(req.url ?? "") && req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(spendCapsFixture()));
      return;
    }
    // Dev only: the Meeting room's transcripts (the fake runtime has no bot bus, so the real /exchanges route has nothing to read).
    const xh = /^\/exchanges\/(x[0-9])\/(hide|unhide)(?:\?|$)/.exec(req.url ?? "");
    if (xh && req.method === "POST" && devReview) { if (xh[2] === "hide") devReview.hidden!.add(xh[1]); else devReview.hidden!.delete(xh[1]); res.writeHead(200, { "content-type": "application/json" }); res.end('{"ok":true}'); return; }
    const xm = /^\/exchanges\/(x[0-9])(?:\?|$)/.exec(req.url ?? "");
    if (xm && req.method === "GET") { const ex = exchangeFixture(xm[1]); res.writeHead(ex ? 200 : 404, { "content-type": "application/json" }); res.end(JSON.stringify(ex ? { exchange: ex } : { error: "not_found" })); return; }
    try {
      if (await fake.handle(req, res)) return;
    } catch { if (!res.headersSent) { res.writeHead(500); res.end(); } return; }
    const up = httpRequest({ host: "127.0.0.1", port: backendPort, method: req.method, path: req.url, headers: req.headers }, (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });
    up.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    req.pipe(up);
  });
  await new Promise<void>((resolve) => front.listen(port, host, () => resolve()));
  console.log(`Daebot gateway (FAKE runtime + fake bots/models REST) listening\n  http://${host}:${port}/?token=${gw.token}`);
  const stop = () => void gw.close().then(() => { front.close(); front.closeAllConnections(); process.exit(0); });
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

/** Dev only: a made-up knowledge graph for the Brain explorer (the real one is MIND's /developer/v1/graph/nodes). */
function brainFixture(mind: string, focus?: string) {
  const names = mind === "main"
    ? ["Anthony", "MIND", "Daebot", "Daebot Studio", "Client A", "Client B", "Client C", "Render", "Claim Wizard", "Fico", "Client D", "Astra AI", "The Brain", "Knowledge graph", "BotsByMIND", "Lira", "Dae", "Pikachu", "Everest", "Client E", "Stripe", "Vercel", "TestFlight", "Nightly release"]
    : ["Inbox triage", "Daily digest", "Graph upkeep", "Stale records", "Lessons", "Anthony", "MIND", "Folder routes", "Duplicates", "Supersede rule"];
  const nodes = names.map((id, i) => ({ id, labels: [id], properties: { entity_type: ["person", "product", "organization", "concept", "task"][i % 5], description: `${id}: a ${["person", "product", "organization", "concept", "task"][i % 5]} in this mind (dev fixture).` } }));
  const edges: { source: string; target: string; properties: { keywords: string } }[] = [];
  for (let i = 1; i < names.length; i++) { edges.push({ source: names[i]!, target: names[Math.floor((i - 1) / 2)]!, properties: { keywords: "related" } }); if (i % 3 === 0) edges.push({ source: names[i]!, target: names[(i * 7) % names.length]!, properties: { keywords: "works with" } }); }
  return shapeBrain({ nodes, edges }, { mind, focus, max: 90 });
}

/** Dev only: the page the scripted canvas_show call puts on the canvas (a self-contained dashboard with inline style and script). */
const CANVAS_FIXTURE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Q4 pipeline</title>
<style>:root{color-scheme:light dark;--ink:#141211;--bg:#fbf6ee;--card:#fff;--line:#e8dccb;--acc:#d92d2d}@media(prefers-color-scheme:dark){:root{--ink:#f6ead8;--bg:#0f0d0b;--card:#1b1815;--line:#2e2924}}
body{margin:0;font:15px/1.45 system-ui,-apple-system,sans-serif;background:var(--bg);color:var(--ink);padding:24px}h1{font-size:22px;margin:0 0 4px}p.s{margin:0 0 20px;opacity:.7}
.g{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:20px}.k{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px}.k b{display:block;font-size:24px}
.bar{height:10px;border-radius:6px;background:var(--line);overflow:hidden;margin-top:8px}.bar i{display:block;height:100%;background:var(--acc)}
table{width:100%;border-collapse:collapse;background:var(--card);border-radius:14px;overflow:hidden}td,th{padding:10px 12px;border-bottom:1px solid var(--line);text-align:left}</style></head>
<body><h1>Q4 pipeline</h1><p class="s">Stage totals and what needs you this week</p>
<div class="g"><div class="k">Prospects<b>42</b><div class="bar"><i style="width:84%"></i></div></div><div class="k">Proposals<b>11</b><div class="bar"><i style="width:44%"></i></div></div><div class="k">Closing<b>5</b><div class="bar"><i style="width:20%"></i></div></div><div class="k">Won<b id="won">$0</b></div></div>
<table><tr><th>Deal</th><th>Stage</th><th>Next step</th></tr><tr><td>Northwind</td><td>Proposal</td><td>Send revised scope</td></tr><tr><td>Bluebird Co</td><td>Closing</td><td>Contract review Thu</td></tr><tr><td>Harbor Labs</td><td>Closing</td><td>Pricing call</td></tr></table>
<script>let v=0;const t=86400,e=document.getElementById("won");const id=setInterval(()=>{v+=4300;if(v>=t){v=t;clearInterval(id)}e.textContent="$"+v.toLocaleString()},16)</script></body></html>`;
