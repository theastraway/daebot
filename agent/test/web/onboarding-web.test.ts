import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const o: any = await import(new URL("../../web/onboarding.js", import.meta.url).href);
const web = (f: string) => readFileSync(join(import.meta.dirname, "..", "..", "web", f), "utf8");

function mem() { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, m }; }

test("shouldOnboard: once per account in the iPhone app; ?welcome=1 forces, ?welcome=0 hides; never signed out", () => {
  const s = mem();
  assert.equal(o.shouldOnboard({ username: "alice", iosApp: true, storage: s }), true);
  assert.equal(o.shouldOnboard({ username: "alice", iosApp: false, storage: s }), false, "plain browser: only on request");
  assert.equal(o.shouldOnboard({ username: "alice", iosApp: false, search: "?welcome=1", storage: s }), true);
  assert.equal(o.shouldOnboard({ username: "", iosApp: true, storage: s }), false);
  assert.equal(o.shouldOnboard({ username: "alice", iosApp: true, search: "?welcome=0", storage: s }), false);
  o.markOnboarded(s, "Alice", 5);
  assert.equal(s.m.get("daebot:onboarded:alice"), "5");
  assert.equal(o.shouldOnboard({ username: "alice", iosApp: true, storage: s }), false, "done for this account");
  assert.equal(o.shouldOnboard({ username: "bob", iosApp: true, storage: s }), true, "another account on the same phone still gets it");
  assert.equal(o.shouldOnboard({ username: "alice", iosApp: true, search: "?welcome=1", storage: s }), true, "re-run on request");
  const broken = { getItem() { throw new Error("off"); }, setItem() { throw new Error("off"); } };
  assert.equal(o.shouldOnboard({ username: "alice", iosApp: true, storage: broken }), true);
  o.markOnboarded(broken, "alice"); // no throw
});

test("connectedApps / suggestApps: connected names; suggestions skip connected and unconfigured, Google first", () => {
  const providers = [
    { provider: "dropbox", name: "Dropbox", connected: false },
    { provider: "github", name: "GitHub", connected: true },
    { provider: "zoom", name: "Zoom", connected: false },
    { provider: "google", name: "Google", connected: false },
    { provider: "microsoft", name: "Microsoft 365", connected: false, configured: false },
  ];
  assert.deepEqual(o.connectedApps({ providers }), ["GitHub"]);
  assert.deepEqual(o.suggestApps({ providers }, 3).map((p: any) => p.provider), ["google", "dropbox", "zoom"]);
  assert.deepEqual(o.connectedApps(null), []);
  assert.deepEqual(o.suggestApps(undefined), []);
});

test("foundRows: account and plan, apps (capped), the brief line; empty states say what happens next", () => {
  const r = o.foundRows({ me: { username: "alice", tierName: "Plus" }, apps: ["Google", "GitHub", "Dropbox", "Slack"], brief: { line: "Two invoices are due today." } });
  assert.deepEqual(r.map((x: any) => x.ok), [true, true, true]);
  assert.equal(r[0].detail, "@alice · Plus plan");
  assert.equal(r[1].detail, "Google, GitHub, Dropbox +1");
  assert.equal(r[2].detail, "Two invoices are due today.");
  const e = o.foundRows({});
  assert.deepEqual(e.map((x: any) => x.ok), [false, false, false]);
  assert.match(e[1].detail, /None yet/);
});

test("foundSub: honest for a brand-new MIND", () => {
  assert.match(o.foundSub(o.foundRows({ me: { username: "a" } })), /Yours is new/);
  assert.match(o.foundSub(o.foundRows({ me: { username: "a" }, apps: ["Google"] })), /already knows your work/);
});

test("memoryState / aiState read the existing bridge and BYO answers", () => {
  assert.equal(o.memoryState({ db: { mode: "cloud" } }).mode, "cloud");
  assert.deepEqual(o.memoryState({ db: { mode: "own", configured: true, host: "db.acme.io", database: "mind" } }), { mode: "own", line: "Connected: db.acme.io/mind." });
  assert.equal(o.memoryState({ signed_out: true }).mode, "cloud");
  assert.equal(o.aiState({ feature_enabled: true, configured: false }).mode, "cloud");
  assert.deepEqual(o.aiState({ feature_enabled: true, configured: true, provider: "openrouter", key_last4: "abcd" }), { mode: "own", byoAvailable: true, provider: "openrouter", last4: "abcd" });
  assert.equal(o.aiState(null).byoAvailable, false);
  assert.equal(o.calendarGranted({ access: "granted" }), true);
  assert.equal(o.calendarGranted({ access: "denied" }), false);
  assert.equal(o.calendarGranted(null), false);
});

test("firstPrompt reads MIND and the connected apps and never acts outward on its own", () => {
  const p = o.firstPrompt({ apps: ["Google", "GitHub"] });
  assert.match(p, /my MIND and my connected apps \(Google, GitHub\)/);
  assert.match(p, /three things you can take off my plate/);
  assert.match(p, /Do not send, post or pay/);
  assert.match(o.firstPrompt({}), /Look through my MIND:/);
});

// A small DOM: enough for createOnboarding to paint, click and finish.
function fakeDoc() {
  const mk = (tag: string, cls = "", text?: string): any => {
    const el: any = {
      tag, className: cls, textContent: text ?? "", kids: [] as any[], parent: null, hidden: false, disabled: false, type: "", dataset: {} as any, attrs: {} as any, on: {} as any,
      classList: { add: (c: string) => { el.className += ` ${c}`; }, remove: (c: string) => { el.className = el.className.replace(` ${c}`, ""); }, toggle() {} },
      append(...k: any[]) { for (const c of k) { c.parent = el; el.kids.push(c); } },
      replaceChildren(...k: any[]) { el.kids = []; el.append(...k); },
      remove() { if (el.parent) el.parent.kids = el.parent.kids.filter((x: any) => x !== el); el.parent = null; },
      setAttribute(k: string, v: string) { el.attrs[k] = v; },
      addEventListener(e: string, f: any) { el.on[e] = f; },
      get childElementCount() { return el.kids.length; },
      get isConnected() { let n = el; while (n.parent) n = n.parent; return n === body; },
      focus() {},
    };
    return el;
  };
  const body = mk("body");
  const find = (n: any, pred: (x: any) => boolean): any => { if (pred(n)) return n; for (const k of n.kids) { const f = find(k, pred); if (f) return f; } return null; };
  return { h: mk, doc: { body }, body, find };
}

test("createOnboarding: seven steps, both bring-your-own forms mount on pick, Start hands the first prompt over once", async () => {
  const { h, doc, body, find } = fakeDoc();
  const s = mem();
  const calls: string[] = []; const mounted: string[] = []; let finished: any = "unset";
  const json = async (u: string) => {
    calls.push(u);
    if (u === "/auth/me") return { username: "alice", tierName: "Plus" };
    if (u === "/apps/integrations") return { providers: [{ provider: "google", name: "Google", connected: true }, { provider: "github", name: "GitHub", connected: false }] };
    if (u.startsWith("/home/brief")) return { line: "Ship the deck." };
    if (u === "/bridges") return { feature_available: true, db: { mode: "cloud" } };
    if (u === "/byo-llm") return { feature_enabled: true, configured: false };
    return {};
  };
  const ob = o.createOnboarding({ h, json, storage: s, username: "alice", doc, connectApp: () => {}, mountForm: (k: string, host: any) => { mounted.push(k); host.append(h("div", "form", k)); }, calendar: null, onFinish: (p: any) => { finished = p; } });
  ob.open();
  assert.equal(ob.isOpen(), true);
  const primary = () => find(body, (x) => x.className === "ob-primary");
  const tick = () => new Promise((r) => setTimeout(r, 0));
  assert.equal(ob.step(), "welcome"); assert.equal(primary().textContent, "Get started");
  primary().on.click(); await tick(); assert.equal(ob.step(), "found");
  await tick();
  assert.ok(find(body, (x) => x.textContent === "@alice · Plus plan"), "found shows the account");
  assert.ok(find(body, (x) => x.textContent === "Ship the deck."), "found shows the brief line");
  primary().on.click(); await tick(); await tick(); assert.equal(ob.step(), "memory");
  const ownDb = find(body, (x) => x.tag === "input" && x.value === "own");
  ownDb.checked = true; ownDb.on.change(); assert.deepEqual(mounted, ["db"]);
  primary().on.click(); await tick(); await tick(); assert.equal(ob.step(), "ai");
  const ownAi = find(body, (x) => x.tag === "input" && x.value === "own");
  ownAi.checked = true; ownAi.on.change(); assert.deepEqual(mounted, ["db", "llm"]);
  primary().on.click(); await tick(); assert.equal(ob.step(), "data");
  assert.equal(find(body, (x) => x.className === "ob-acc").kids.length, 4);
  const secondary = () => find(body, (x) => x.className === "ob-secondary");
  assert.equal(secondary().hidden, true, "no second button outside the apps step");
  primary().on.click(); await tick(); await tick(); assert.equal(ob.step(), "apps");
  assert.equal(secondary().hidden, false); assert.equal(secondary().textContent, "Not now");
  assert.ok(find(body, (x) => x.textContent === "Google ✓"));
  assert.ok(find(body, (x) => x.textContent === "GitHub"), "GitHub offered to connect");
  primary().on.click(); await tick(); assert.equal(ob.step(), "ready"); assert.equal(primary().textContent, "Start");
  primary().on.click();
  assert.equal(ob.isOpen(), false);
  assert.match(finished, /connected apps \(Google\)/);
  assert.equal(s.getItem("daebot:onboarded:alice") !== null, true);
  assert.equal(calls.filter((u) => u === "/auth/me").length, 1, "each source is fetched once");
});

test("apps: Connect says what happens next; coming back to the app reloads the connected apps", async () => {
  const { h, find, body } = fakeDoc();
  const listeners: any = {};
  const doc: any = { body, hidden: false, addEventListener: (e: string, f: any) => { listeners[e] = f; }, removeEventListener: (e: string) => { delete listeners[e]; } };
  let n = 0; let connected = false;
  const json = async (u: string) => { if (u === "/apps/integrations") { n++; return { providers: [{ provider: "google", name: "Google", connected }] }; } return {}; };
  const ob = o.createOnboarding({ h, json, storage: mem(), username: "c", doc, connectApp: async () => {}, mountForm() {}, calendar: null, onFinish() {} });
  ob.open(); ob.go(5);
  const tick = () => new Promise((r) => setTimeout(r, 0));
  await tick(); await tick();
  const btn = find(body, (x) => x.className === "ob-app-btn");
  await btn.on.click();
  assert.match(find(body, (x) => x.className === "ob-app-say").textContent, /Finish Google sign-in, then come back here/);
  connected = true; const before = n;
  listeners.visibilitychange(); await tick(); await tick();
  assert.equal(n, before + 1, "apps read again");
  assert.ok(find(body, (x) => x.textContent === "Google ✓"));
  find(body, (x) => x.className === "ob-skip").on.click();
  assert.equal(listeners.visibilitychange, undefined, "listener removed on close");
});

test("Skip closes without a prompt and still marks the account done", () => {
  const { h, doc, find, body } = fakeDoc();
  const s = mem(); let finished: any = "unset";
  const ob = o.createOnboarding({ h, json: async () => ({}), storage: s, username: "bob", doc, connectApp() {}, mountForm() {}, calendar: null, onFinish: (p: any) => { finished = p; } });
  ob.open();
  find(body, (x) => x.className === "ob-skip").on.click();
  assert.equal(finished, null); assert.equal(ob.isOpen(), false); assert.ok(s.getItem("daebot:onboarded:bob"));
});

test("wiring: app.js opens it after boot; connections exposes mount; index.html loads the stylesheet before touch.css; no innerHTML", () => {
  const app = web("app.js");
  assert.match(app, /import \{ createOnboarding, shouldOnboard \} from "\/onboarding\.js";/);
  assert.match(app, /maybeOnboard\(\);\n\}/);
  assert.match(app, /mountForm: \(kind, host\) => connections\.mount\(kind, host\)/);
  assert.match(app, /if \(iosApp\) setTimeout\(\(\) => els\.input\.blur\(\), 0\);/);
  assert.match(web("connections.js"), /return \{ open: \(\) => setOpen\(true\), close: \(\) => setOpen\(false\), mount \};/);
  const html = web("index.html");
  assert.ok(html.indexOf("/onboarding.css") > 0 && html.indexOf("/onboarding.css") < html.indexOf("/touch.css"));
  assert.doesNotMatch(web("onboarding.js"), /innerHTML|insertAdjacentHTML/);
  // style.css has [hidden] { display: none !important }: the Back button must keep its grid column on step 1, so it is hidden by visibility.
  assert.match(web("onboarding.css"), /\.ob-back\.off \{ visibility: hidden; \}/);
  assert.doesNotMatch(web("onboarding.js"), /back\.hidden/);
  assert.doesNotMatch(web("onboarding.js"), /Claude|Anthropic's|Duet/);
});

test("interests: search, add your own, the saved body, and a first request built from them", async () => {
  const i: any = await import(new URL("../../web/interests.js", import.meta.url).href);
  const d = JSON.parse(web("interests.json"));
  assert.equal(d.interests.length, 100);
  for (const x of d.interests) assert.ok(readFileSync(join(import.meta.dirname, "..", "..", "web", "interest-icons", `${x.icon}.svg`), "utf8").includes("<svg"), x.icon);
  assert.equal(i.findInterests(d.interests, "cook")[0].id, "cooking");
  assert.equal(i.customInterest(d.interests, "cooking", []), "", "already on the list");
  assert.equal(i.customInterest(d.interests, "  pigeon   racing ", []), "Pigeon racing");
  assert.equal(i.customInterest(d.interests, "pigeon racing", ["Pigeon racing"]), "");
  const picks = { ids: ["cooking", "restaurants"], custom: ["Pigeon racing"], details: { restaurants: ["Italian"], gone: ["x"] } };
  assert.deepEqual(i.setupBody(d.interests, picks), { action: "complete", interests: ["Cooking", "Restaurants", "Pigeon racing"], custom: ["Pigeon racing"], details: { Restaurants: ["Italian"] } });
  assert.match(o.firstPrompt({ likes: i.pickedLabels(d.interests, picks) }), /Pigeon racing, Cooking, Restaurants \(Italian\)/);
  assert.match(o.firstPrompt({ apps: ["Google"], likes: ["Golf"] }), /connected apps \(Google\)/, "with apps it reads the work first");
});
