// Every Daebot session is logged to the signed-in tenant's MIND as ONE Agent Session, from every device, with its messages once.
process.env.DAEBOT_BOTS_ENABLED = "1";
import { test } from "node:test";
import assert from "node:assert/strict";
import { hostedRig, deskRig, until, sleep, localSession } from "./rig.ts";
import { parseSse } from "../gateway/helpers.ts";
import { messagesFrom, SessionLogger } from "../../src/mind/session-log.ts";
import { createFileStore } from "../../src/persist.ts";
import { rec } from "./helpers.ts";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const mindRows = (hosted: Awaited<ReturnType<typeof hostedRig>>, user = "alice") => [...hosted.fake.agentSessions.values()].filter((r) => r.user === user);
const said = (r: { messages: { role: string; content: string }[] }) => r.messages.filter((m) => m.role !== "tool").map((m) => `${m.role}:${m.content}`);

test("messagesFrom: user at once, assistant only when its turn is done, tools summarised, photos named", () => {
  const h: any[] = [
    { type: "user", text: "hi", id: "u1", photos: [{ id: "p1", name: "a.jpg", width: 1, height: 1 }] },
    { type: "toolStart", tool: "bash", receiptId: "r1", args: {} }, { type: "toolStart", tool: "bash", receiptId: "r2", args: {} },
    { type: "text", delta: "work" }, { type: "text", delta: "ing" },
  ];
  let r = messagesFrom(h, 0);
  assert.deepEqual(r.msgs.map((m) => m.role), ["user"]);
  assert.equal(r.upTo, 1, "the unfinished turn waits");
  assert.match(r.msgs[0].content, /1 photo attached: a\.jpg/);
  h.push({ type: "done", finalText: "working" });
  r = messagesFrom(h, 1);
  assert.deepEqual(r.msgs, [{ role: "tool", content: "Tools: bash x2" }, { role: "assistant", content: "working" }]);
  assert.equal(r.upTo, h.length);
});

test("messagesFrom: says who sent a message when it knows, and when it was sent if it is logged late", () => {
  const now = Date.now(), old = now - 60 * 60_000;
  const { msgs } = messagesFrom([
    { type: "user", text: "mine", typed: true, at: now }, { type: "user", text: "a routine", typed: false, at: now },
    { type: "user", text: "before this flag" }, { type: "user", text: "sent offline", typed: true, at: old },
  ] as any[], 0);
  assert.deepEqual(msgs, [
    { role: "user", content: "mine", meta: { typed: true } }, { role: "user", content: "a routine", meta: { typed: false } },
    { role: "user", content: "before this flag" }, { role: "user", content: "sent offline", meta: { typed: true }, created_at: new Date(old).toISOString() },
  ]);
});

test("a message sent from a Daebot screen reaches MIND as typed", async () => {
  const hosted = await hostedRig({ script: [{ text: "one" }] });
  try {
    const web = await hosted.as(hosted.keys.alice);
    const made = await web("POST", "/sessions", { surface: "web" });
    const id = JSON.parse(made.body).sessionId as string;
    await web("POST", `/sessions/${id}/send`, { text: "I typed this" });
    await until(() => mindRows(hosted).some((r) => said(r).includes("user:I typed this")));
    const m = mindRows(hosted).flatMap((r) => r.messages).find((x) => x.content === "I typed this") as { meta?: unknown };
    assert.deepEqual(m.meta, { typed: true });
  } finally { await hosted.close(); }
});

test("text a button wrote is not the person's own, from the page and from a desktop whose chat runs in MIND Cloud", async () => {
  const hosted = await hostedRig({ script: [{ text: "one" }, { text: "two" }, { text: "three" }, { text: "four" }, { text: "five" }] });
  const desk = await deskRig(hosted, hosted.keys.alice);
  const metaOf = (text: string) => (mindRows(hosted).flatMap((r) => r.messages).find((x) => x.content === text) as { meta?: unknown } | undefined)?.meta;
  try {
    const web = await hosted.as(hosted.keys.alice);
    const id = JSON.parse((await web("POST", "/sessions", { surface: "web" })).body).sessionId as string;
    await web("POST", `/sessions/${id}/send`, { text: "Using GitHub, list my repos", typed: false });
    await until(() => mindRows(hosted).some((r) => said(r).includes("assistant:one")));
    assert.deepEqual(metaOf("Using GitHub, list my repos"), { typed: false });
    const d = await localSession(desk, { surface: "desktop", title: "Cloud chat" });
    assert.equal((await desk.api("PATCH", `/sessions/${d}`, { home: "cloud" })).status, 200);
    await desk.api("POST", `/sessions/${d}/send`, { text: "Take over this task", typed: false });
    await until(() => mindRows(hosted).some((r) => said(r).includes("user:Take over this task")));
    assert.deepEqual(metaOf("Take over this task"), { typed: false });
    await until(() => mindRows(hosted).some((r) => said(r).includes("assistant:two")));
    await desk.api("POST", `/sessions/${d}/send`, { text: "I typed this in the Mac app" });
    await until(() => mindRows(hosted).some((r) => said(r).includes("user:I typed this in the Mac app")));
    assert.deepEqual(metaOf("I typed this in the Mac app"), { typed: true });
    await hosted.host(hosted.keys.alice, "POST", "/api/agent/turn", { text: "another program sent this", surface: "api" });
    await until(() => mindRows(hosted).some((r) => said(r).includes("user:another program sent this")));
    assert.equal(metaOf("another program sent this"), undefined, "a caller that does not say stays unmarked");
    await hosted.host(hosted.keys.alice, "POST", "/api/agent/turn", { text: "⟦bob⟧ a guest wrote this", surface: "api", typed: true });
    await until(() => mindRows(hosted).some((r) => r.messages.some((m) => m.content.includes("a guest wrote this"))));
    assert.deepEqual(metaOf("⟦bob⟧ a guest wrote this"), { typed: false });
  } finally { await desk.close(); await hosted.close(); }
});

test("button text for a bot on another computer: kept as not typed while it waits, replayed with the mark, and stored that way; the next typed message is the person's", async () => {
  const hosted = await hostedRig({ script: [{ text: "SERVER SHOULD NOT ANSWER" }], onlineMs: 300 });
  const desk = await deskRig(hosted, hosted.keys.alice, { script: [{ text: "x" }] });
  let desk2: Awaited<ReturnType<typeof deskRig>> | undefined;
  try {
    const bot = JSON.parse((await desk.api("POST", "/bots", { slug: "scout", name: "Scout" })).body).bot;
    const web = await hosted.as(hosted.keys.alice);
    const seen = async () => JSON.parse((await web("GET", "/bots")).body).bots.find((b: any) => b.slug === "scout" && b.remoteDevices?.length);
    await until(seen);
    await desk.api("PATCH", `/bots/${bot.id}`, { remote: true });
    const hostBot = await until(async () => { const b = await seen(); return b?.remote ? b : undefined; });
    await desk.close(); // the computer is off
    await sleep(450);
    const { sessionId } = JSON.parse((await web("POST", "/sessions", { surface: "web", bot: hostBot.id })).body);
    const waiting = web("POST", `/sessions/${sessionId}/send`, { text: "Take over this task", typed: false });
    await sleep(300);
    const replay = web("GET", `/sessions/${sessionId}/events`); // what a page that opens the waiting chat is given
    await sleep(200);
    desk2 = await deskRig(hosted, hosted.keys.alice, { script: [{ text: "on it" }, { text: "sure" }], dir: desk.dir });
    await waiting;
    const first = parseSse((await replay).body).find((e: any) => e.type === "user");
    assert.deepEqual(first, { type: "user", text: "Take over this task", typed: false });
    await web("POST", `/sessions/${sessionId}/send`, { text: "I typed this one" });
    const metaOf = (text: string) => (mindRows(hosted).flatMap((r) => r.messages).find((x) => x.content === text) as { meta?: unknown } | undefined)?.meta;
    await until(() => metaOf("Take over this task") && metaOf("I typed this one"));
    assert.deepEqual([metaOf("Take over this task"), metaOf("I typed this one")], [{ typed: false }, { typed: true }]);
  } finally { await desk2?.close(); await hosted.close(); }
});

test("the first-run prompt, Take over this task and Try it are sent as app-written", () => {
  const web = (f: string) => readFileSync(new URL(`../../web/${f}`, import.meta.url), "utf8");
  assert.match(web("app.js"), /sendMessage\(prompt, \[\], undefined, \{ firstRun: true, typed: false \}\)/);
  assert.match(web("studio.js"), /dropBrief\(t, b\), t\.title, \{ typed: false \}\)/);
  assert.equal(web("app.js").match(/kind: "user", text: ev\.text, \.\.\.\(ev\.typed === false/g)?.length, 2, "a rebuilt chat keeps the mark for a resend");
  assert.match(web("mindwork.js"), /ask\(tryPrompt\(r\), \{ typed: false \}\)/);
});

test("a request the voice model worded in a live call is never the owner's own message, though its turn stays interactive", async () => {
  const { SessionManager } = await import("../../src/gateway/sessions.ts");
  const { createRuntime } = await import("../../src/runtime.ts");
  const { baseCfg, FakeProvider } = await import("../core/helpers.ts");
  const store = createFileStore(mkdtempSync(join(tmpdir(), "daebot-typed-")));
  const m = new SessionManager(createRuntime(baseCfg(), { provider: new FakeProvider([{ text: "a" }, { text: "b" }, { text: "c" }]), store }));
  try {
    const ls = await m.open({ surface: "voice" });
    await m.turn(ls.id, "The user is upset and wants it cancelled", () => {}, undefined, "user", true, undefined, { typed: false });
    await m.turn(ls.id, "cancel it", () => {}, undefined, "user", true);
    await m.turn(ls.id, "from the agent API", () => {}, undefined, "user", false);
    const users = store.load(ls.id)!.history.filter((e) => e.type === "user") as { typed?: boolean; at?: number }[];
    assert.deepEqual(users.map((u) => u.typed), [false, true, undefined]);
    assert.ok(users.every((u) => typeof u.at === "number"), "every message keeps when it was sent");
  } finally { await m.closeAll(); }
  const gateway = readFileSync(new URL("../../src/gateway/index.ts", import.meta.url), "utf8");
  const voice = gateway.slice(gateway.indexOf("post: async (owner, id, text)"), gateway.indexOf("post: async (owner, id, text)") + 2600);
  assert.equal(voice.match(/\{ typed: false \}/g)?.length, 2, "ask_daebot and post_to_session both say so");
  assert.match(gateway, /runs\.start\(id, text, undefined, false\)/, "a page that joins the live turn is told too");
});

test("a desktop session is logged to the tenant's MIND (once, with its messages); a phone message on the same session lands in the SAME MIND session", async () => {
  const hosted = await hostedRig({ script: [{ text: "phone reply" }] });
  const desk = await deskRig(hosted, hosted.keys.alice, { script: [{ text: "mac reply" }] });
  try {
    const sessionId = await localSession(desk, { surface: "desktop", title: "Plan the week" });
    await desk.api("POST", `/sessions/${sessionId}/send`, { text: "from the mac" });
    await until(() => mindRows(hosted).some((r) => said(r).includes("assistant:mac reply")));
    // the phone continues it on daebot.live
    await until(() => hosted.store.load(sessionId));
    await desk.api("POST", "/sync/now");
    const web = await hosted.as(hosted.keys.alice);
    await web("POST", "/sessions", { surface: "web", resumeId: sessionId }); // the phone opens the chat it saw in its list
    assert.equal((await web("PATCH", `/sessions/${sessionId}`, { home: "cloud" })).status, 200); // the person moves it to MIND Cloud to continue there
    await web("POST", `/sessions/${sessionId}/send`, { text: "from the phone" });
    await until(() => said(mindRows(hosted)[0] ?? { messages: [] }).includes("assistant:phone reply"));
    await desk.api("POST", "/sync/now"); await sleep(500); await desk.api("POST", "/sync/now");
    const rows = mindRows(hosted).filter((r) => r.external_session_id === sessionId);
    assert.equal(rows.length, 1, "one MIND session for the one Daebot session, whichever device wrote");
    assert.equal(rows[0].source_key, "daebot");
    assert.equal(rows[0].title, "Plan the week");
    assert.deepEqual(said(rows[0]), ["user:from the mac", "assistant:mac reply", "user:from the phone", "assistant:phone reply"], "every message once, in order");
    // bob's tenant holds nothing of alice's
    assert.equal(mindRows(hosted, "bob").length, 0);
  } finally { await desk.close(); await hosted.close(); }
});

test("a bot thread is logged under daebot-bot-<slug>; a bot-to-bot DM is logged as its OWN session under daebot-bot-to-bot, never in MAIN", async () => {
  const hosted = await hostedRig();
  const desk = await deskRig(hosted, hosted.keys.alice, { script: [{ text: "scout here" }] });
  try {
    const bot = JSON.parse((await desk.api("POST", "/bots", { slug: "scout", name: "Scout" })).body).bot;
    await desk.api("PATCH", `/bots/${bot.id}`, { remote: true }); // "Run on a computer": the bot's threads run on this computer (the standard is MIND Cloud)
    const { sessionId } = JSON.parse((await desk.api("POST", "/sessions", { surface: "desktop", bot: bot.id })).body);
    await desk.api("POST", `/sessions/${sessionId}/send`, { text: "scout, report" });
    await until(() => mindRows(hosted).some((r) => r.source_key === "daebot-bot-scout" && said(r).includes("assistant:scout here")));
    const store = desk.store;
    await store.save({ ...rec("dm_1", { surface: "bot", title: "Scout to Daebot", bot: bot.id, peer: "main", texts: [["u1", "status between bots"], ["a1", "all clear"]] }), owner: "owner" });
    await until(() => mindRows(hosted).some((r) => r.external_session_id === "dm_1"));
    const dm = mindRows(hosted).find((r) => r.external_session_id === "dm_1")!;
    assert.equal(dm.source_key, "daebot-bot-to-bot", "its own source, labelled bot to bot");
    assert.equal(dm.title, "Bot to bot: Scout to Daebot");
    assert.deepEqual(hosted.fake.seen.find((x) => x.path.endsWith("/agent-sessions/open") && x.body?.external_session_id === "dm_1")?.body.tags, ["bot-to-bot"], "tagged bot-to-bot in MIND");
    assert.equal(hosted.fake.seen.filter((x) => x.path.endsWith("/agent-sessions/open") && x.body?.external_session_id === sessionId).every((x) => x.body.tags === undefined), true, "an ordinary bot thread carries no such tag");
    assert.ok(said(dm).some((x) => x.includes("status between bots")));
    assert.ok(!mindRows(hosted).some((r) => r.source_key === "daebot" && JSON.stringify(r.messages).includes("status between bots")), "never in the MAIN session");
    assert.equal(mindRows(hosted).filter((r) => r.external_session_id === "dm_1").length, 1);
  } finally { await desk.close(); await hosted.close(); }
});

test("a signed-in user whose key lacks the chat scopes: hosted asks MIND to add them (admin key), then logs the chat; the first 403 never loses a message", async () => {
  const hosted = await hostedRig({ script: [{ text: "logged anyway" }] });
  try {
    hosted.fake.adminKeys.add(hosted.cfgKey);
    hosted.fake.chatScopeless.add(hosted.keys.alice);
    const web = await hosted.as(hosted.keys.alice);
    const { sessionId } = JSON.parse((await web("POST", "/sessions", { surface: "web", title: "No scope yet" })).body);
    await web("POST", `/sessions/${sessionId}/send`, { text: "hello from the web" });
    await until(() => mindRows(hosted).some((r) => r.external_session_id === sessionId && said(r).includes("assistant:logged anyway")));
    assert.equal(hosted.fake.chatScopeless.has(hosted.keys.alice), false, "MIND upgraded the user's key");
    const up = hosted.fake.seen.filter((x) => x.path === "/developer/v1/agent-sessions/daebot-scopes");
    assert.equal(up.length, 1, "asked once");
    assert.equal(up[0].key, hosted.cfgKey, "with the server's admin key, not the user's");
    assert.equal(up[0].body.key, hosted.keys.alice);
    assert.deepEqual(said(mindRows(hosted).find((r) => r.external_session_id === sessionId)!), ["user:hello from the web", "assistant:logged anyway"]);
    // bob's key was never touched
    assert.equal(hosted.fake.seen.some((x) => x.path.endsWith("daebot-scopes") && x.body?.key === hosted.keys.bob), false);
  } finally { await hosted.close(); }
});

test("BACKFILL: sessions saved before logging existed are logged on first run, not twice on the second", async () => {
  const hosted = await hostedRig();
  const dir = mkdtempSync(join(tmpdir(), "desk-old-"));
  const old = createFileStore(dir);
  await old.save(rec("old_1", { title: "An old chat", texts: [["u1", "old question"], ["a1", "old answer"]] }));
  const desk = await deskRig(hosted, hosted.keys.alice, { dir, sync: false });
  try {
    await until(() => mindRows(hosted).some((r) => r.external_session_id === "old_1"));
    const row = mindRows(hosted).find((r) => r.external_session_id === "old_1")!;
    await until(() => said(row).length === 2);
    assert.deepEqual(said(row), ["user:old question", "assistant:old answer"]);
    await desk.close();
    const again = await deskRig(hosted, hosted.keys.alice, { dir, sync: false });
    await sleep(600);
    assert.equal(mindRows(hosted).filter((r) => r.external_session_id === "old_1").length, 1);
    assert.equal(said(mindRows(hosted).find((r) => r.external_session_id === "old_1")!).length, 2, "not logged a second time");
    await again.close();
  } finally { await hosted.close(); }
});

test("a deleted chat closes its MIND session with a note; the history stays", async () => {
  const hosted = await hostedRig();
  const desk = await deskRig(hosted, hosted.keys.alice, { script: [{ text: "ok" }] });
  try {
    const sessionId = await localSession(desk, { surface: "desktop" });
    await desk.api("POST", `/sessions/${sessionId}/send`, { text: "keep my history" });
    await until(() => mindRows(hosted).some((r) => said(r).includes("assistant:ok")));
    await desk.api("DELETE", `/sessions/${sessionId}?purge=1`);
    const row = (await until(() => mindRows(hosted).find((r) => r.status === "ended")))!;
    assert.match(row.summary ?? "", /deleted/);
    assert.deepEqual(said(row), ["user:keep my history", "assistant:ok"]);
  } finally { await desk.close(); await hosted.close(); }
});

test("MIND unreachable: nothing is lost, the logger retries and writes each message once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "log-retry-"));
  const store = createFileStore(dir);
  const calls: any[] = [];
  let down = true;
  const client: any = { call: async (_t: string, a: any) => { calls.push(a); if (down) throw new Error("MIND down"); return JSON.stringify(a.action === "open" ? { session_id: "m1", resumed: false } : { ok: true }); } };
  const l = new SessionLogger({ client: () => client, store, owner: "owner", sourceKeyOf: () => "daebot", stateFile: join(dir, "s.json"), retryMs: 80 });
  l.start();
  await store.save(rec("r1", { texts: [["u1", "q"], ["a1", "a"]] }));
  await sleep(300);
  assert.ok(l.stats.errors > 0);
  down = false;
  await until(() => calls.some((c) => c.action === "append"));
  await sleep(200);
  const appended = calls.filter((c) => c.action === "append").flatMap((c) => c.messages.map((m: any) => m.content));
  assert.deepEqual(appended, ["q", "a"]);
  l.stop();
});

test("DESKTOP: a key without the chat scopes is upgraded through daebot.live (which holds the admin key), then the logger writes the chat", async () => {
  const { upgradeViaDaebot } = await import("../../src/mind/scope-upgrade.ts");
  const hosted = await hostedRig();
  try {
    hosted.fake.adminKeys.add(hosted.cfgKey);
    hosted.fake.chatScopeless.add(hosted.keys.alice);
    const dir = mkdtempSync(join(tmpdir(), "log-scope-"));
    const store = createFileStore(dir);
    const mindClient: any = { call: async (_t: string, a: any) => {
      const r = await fetch(`${hosted.fake.base}/agent-sessions/${a.action === "open" ? "open" : `${a.session_id}/${a.action}`}`, { method: "POST", headers: { "x-api-key": hosted.keys.alice, "content-type": "application/json" }, body: JSON.stringify(a) });
      if (!r.ok) { const e: any = new Error(`MIND agent_sessions ${a.action}: HTTP ${r.status} ${(JSON.parse(await r.text()) as any).detail}`); e.status = r.status; throw e; }
      return await r.text();
    } };
    const l = new SessionLogger({ client: () => mindClient, store, owner: "owner", sourceKeyOf: () => "daebot", stateFile: join(dir, "s.json"), retryMs: 80, upgradeScopes: () => upgradeViaDaebot({ url: "https://daebot.live", key: hosted.keys.alice, fetchImpl: hosted.bridge() }) });
    l.start();
    await store.save(rec("dsk1", { texts: [["u1", "from a desktop"], ["a1", "answered"]] }));
    await until(() => mindRows(hosted).some((r) => r.external_session_id === "dsk1" && said(r).includes("assistant:answered")));
    assert.equal(l.stats.upgraded, 1);
    assert.equal(hosted.fake.chatScopeless.has(hosted.keys.alice), false);
    // an unknown key is refused by daebot.live, and nothing is upgraded for it
    assert.equal(await upgradeViaDaebot({ url: "https://daebot.live", key: "mind_" + "z".repeat(30), fetchImpl: hosted.bridge() }), false);
    l.stop();
  } finally { await hosted.close(); }
});
