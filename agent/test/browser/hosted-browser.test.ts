// Hosted browser (daebot.live): the gateway's per-user remote host, the Browser tab's input filter, the embedded child's
// environment, and the browser-service's network and CDP fences. No Chromium needed: the service is faked over fetch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRemoteBrowserHost, hostedBrowserFor, remoteBrowserConfig, resetRemoteBrowsers, userKey } from "../../src/browser/remote.ts";
import { cleanInput } from "../../src/gateway/browser-hosted.ts";
import { childEnv, embeddedMissing, embeddedWanted } from "../../src/browser/embedded.ts";
import { hostedToolAllowed } from "../../src/hosted.ts";
import { createBrowserTool } from "../../src/tools/browser.ts";
import { isBlockedAddress, hostnameRefused, vetTarget } from "../../browser-service/src/netpolicy.ts";
import { cdpAllowed, navigationAllowed, validKey } from "../../browser-service/src/policy.ts";
import { cgroupFreeMb, treeRssMb } from "../../browser-service/src/mem.ts";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const TOKEN = "t".repeat(32);

test("config needs a URL and a long token", () => {
  assert.equal(remoteBrowserConfig({}), undefined);
  assert.equal(remoteBrowserConfig({ DAEBOT_BROWSER_URL: "http://x:1", DAEBOT_BROWSER_TOKEN: "short" }), undefined);
  assert.equal(remoteBrowserConfig({ DAEBOT_BROWSER_URL: "http://x:1/path", DAEBOT_BROWSER_TOKEN: TOKEN }), undefined);
  assert.deepEqual(remoteBrowserConfig({ DAEBOT_BROWSER_URL: "http://127.0.0.1:9/", DAEBOT_BROWSER_TOKEN: TOKEN }), { url: "http://127.0.0.1:9", token: TOKEN });
});

test("users are named to the service by an opaque key, never their id", () => {
  const k = userKey("user-123", TOKEN);
  assert.ok(validKey(k));
  assert.ok(!k.includes("user"));
  assert.notEqual(k, userKey("user-124", TOKEN));
});

test("one host per user; none without config", () => {
  resetRemoteBrowsers();
  assert.equal(hostedBrowserFor("a", {}), undefined);
  const env = { DAEBOT_BROWSER_URL: "http://127.0.0.1:9", DAEBOT_BROWSER_TOKEN: TOKEN };
  const a = hostedBrowserFor("a", env)!;
  assert.equal(hostedBrowserFor("a", env), a);
  assert.notEqual(hostedBrowserFor("b", env), a);
  resetRemoteBrowsers();
});

function fakeService() {
  const calls: { method: string; url: string; body?: unknown; auth?: string }[] = [];
  let tabs: unknown[] = [];
  const f = (async (url: string, init: RequestInit = {}) => {
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method: init.method ?? "GET", url, body, auth: (init.headers as Record<string, string>)?.authorization });
    if (body?.op === "open") tabs = [{ id: "t1", url: body.args.url, title: "Example", active: true, control: "agent" }];
    if (body?.op === "boom") return new Response(JSON.stringify({ ok: false, error: "Every hosted browser is in use right now." }), { status: 503 });
    const state = { started: tabs.length > 0, tabs, notice: null };
    return new Response(JSON.stringify({ ok: true, result: body?.op === "open" ? { tabId: "t1", url: body.args.url, title: "Example" } : { ok: true }, state }), { status: 200 });
  }) as unknown as typeof fetch;
  return { f, calls };
}

test("remote host: calls carry the bearer token and the user's key, and state follows the service", async () => {
  const svc = fakeService();
  const h = createRemoteBrowserHost({ cfg: { url: "http://svc:1", token: TOKEN }, userId: "u1", gatewayOrigin: "https://daebot.live", fetchImpl: svc.f });
  const r = await h.call("open", { url: "https://example.com" }) as { tabId: string };
  assert.equal(r.tabId, "t1");
  assert.equal(svc.calls[0].auth, `Bearer ${TOKEN}`);
  assert.ok(svc.calls[0].url.startsWith(`http://svc:1/v1/s/${userKey("u1", TOKEN)}/call`));
  assert.equal(h.snapshot().tabs[0].url, "https://example.com");
  assert.equal(h.snapshot().pane.open, true, "Daebot opening a page opens the Browser tab");
  await assert.rejects(h.call("boom", {}), /in use/);
});

test("the browser tool drives a remote host and keeps that user's page apart", async () => {
  const svc = fakeService();
  const h = createRemoteBrowserHost({ cfg: { url: "http://svc:1", token: TOKEN }, userId: "u2", fetchImpl: svc.f });
  const tool = createBrowserTool(h, { live: h.live });
  const out = await tool.run({ action: "open", url: "https://example.com" }, { cwd: "/", sessionId: "s" } as never);
  assert.equal(out.ok, true, out.output);
  assert.equal(tool.liveUrl(), "https://example.com");
  const ev = await tool.run({ action: "evaluate", expression: "1" }, { cwd: "/", sessionId: "s" } as never);
  assert.equal(ev.ok, false);
});

test("the plan gate refuses before anything reaches the service", async () => {
  const svc = fakeService();
  const h = createRemoteBrowserHost({ cfg: { url: "http://svc:1", token: TOKEN }, userId: "u3", fetchImpl: svc.f });
  const tool = createBrowserTool(h, { live: h.live, gate: async () => "paid plans only" });
  const out = await tool.run({ action: "open", url: "https://example.com" }, { cwd: "/", sessionId: "s" } as never);
  assert.equal(out.ok, false);
  assert.match(out.output, /paid plans/);
  assert.equal(svc.calls.length, 0);
});

test("Browser tab input: only known kinds, bounded, and no local URLs", () => {
  assert.equal(cleanInput({ kind: "evaluate" }, "").ok, false);
  const c = cleanInput({ kind: "click", x: 99999, y: -5, extra: 1 }, "");
  assert.ok(c.ok && c.body.x === 4000 && c.body.y === 0 && !("extra" in c.body));
  const nav = cleanInput({ kind: "open", url: "example.com" }, "https://daebot.live");
  assert.ok(nav.ok && nav.body.url === "https://example.com");
  assert.equal(cleanInput({ kind: "navigate", url: "file:///etc/passwd" }, "").ok, false);
  assert.equal(cleanInput({ kind: "text", text: "x".repeat(3000) }, "").ok, false);
});

test("hosted tool list offers browser and simulator", () => {
  assert.ok(hostedToolAllowed("browser"));
  assert.ok(hostedToolAllowed("simulator"));
});

test("embedded child: only when asked, and no secrets in its environment", () => {
  assert.equal(embeddedWanted({}), false);
  assert.equal(embeddedWanted({ DAEBOT_BROWSER: "embedded" }), true);
  assert.equal(embeddedWanted({ DAEBOT_BROWSER: "embedded", DAEBOT_BROWSER_URL: "http://svc:1" }), false, "a private service wins");
  const env = childEnv({ PATH: "/bin", MIND_API_KEY: "mind_secret", OPENROUTER_API_KEY: "x", GATEWAY_TOKEN: "y", DAEBOT_SECRET_KEY: "z", BROWSER_MAX_SESSIONS: "2" }, 1234, TOKEN);
  for (const k of ["MIND_API_KEY", "OPENROUTER_API_KEY", "GATEWAY_TOKEN", "DAEBOT_SECRET_KEY"]) assert.equal(env[k], undefined, k);
  assert.equal(env.BROWSER_BIND, "127.0.0.1");
  assert.equal(env.PORT, "1234");
  assert.equal(env.BROWSER_MAX_SESSIONS, "2");
  assert.equal(env.BROWSER_RENDERER_LIMIT, "1");
  assert.ok(Array.isArray(embeddedMissing("/nonexistent")) && embeddedMissing("/nonexistent").length > 0);
});

test("egress fence: private, loopback, metadata and internal names are refused", async () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "192.168.1.1", "::1", "::ffff:10.0.0.1", "fd00::1"]) assert.equal(isBlockedAddress(ip), true, ip);
  assert.equal(isBlockedAddress("93.184.216.34"), false);
  assert.ok(hostnameRefused("daebot"));
  assert.ok(hostnameRefused("foo.internal"));
  assert.equal(hostnameRefused("example.com"), undefined);
  const rebinding = await vetTarget("evil.example.org", 443, async () => [{ address: "1.2.3.4", family: 4 }, { address: "10.0.0.5", family: 4 }]);
  assert.equal(rebinding.ok, false);
  const ok = await vetTarget("example.org", 443, async () => [{ address: "93.184.216.34", family: 4 }]);
  assert.deepEqual(ok, { ok: true, address: "93.184.216.34", family: 4 });
  assert.equal((await vetTarget("example.org", 25, async () => [])).ok, false);
});

test("CDP fence: only the driver's marked readers and input events", () => {
  assert.equal(cdpAllowed("Runtime.evaluate", { expression: "document.cookie" }).ok, false);
  assert.equal(cdpAllowed("Runtime.evaluate", { expression: "/*DAEBOT:read:x*/\n1" }).ok, true);
  assert.equal(cdpAllowed("Network.getCookies", {}).ok, false);
  assert.equal(navigationAllowed("javascript:alert(1)").ok, false);
  assert.equal(navigationAllowed("https://u:p@example.com").ok, false);
  assert.equal(navigationAllowed("about:blank").ok, true);
});

test("free-memory floor reads cgroup v2 then v1", () => {
  const v2 = { "/sys/fs/cgroup/memory.max": "536870912", "/sys/fs/cgroup/memory.current": "268435456" } as Record<string, string>;
  assert.equal(cgroupFreeMb((p) => { if (p in v2) return v2[p]; throw new Error("no"); }), 256);
  assert.equal(cgroupFreeMb((p) => { if (p === "/sys/fs/cgroup/memory.max") return "max"; if (p === "/sys/fs/cgroup/memory.current") return "1"; throw new Error("no"); }), undefined);
  assert.equal(cgroupFreeMb(() => { throw new Error("no"); }), undefined);
});

test("a browser's memory is its process tree's PSS (shared pages split), RSS only where PSS cannot be read", () => {
  const proc = mkdtempSync(join(tmpdir(), "proc-"));
  const mk = (pid: number, ppid: number, rssPages: number, pssKb?: number) => {
    mkdirSync(join(proc, String(pid)));
    const fields = ["S", String(ppid), ...Array(19).fill("0"), String(rssPages)];
    writeFileSync(join(proc, String(pid), "stat"), `${pid} (chrome) ${fields.join(" ")}`);
    if (pssKb !== undefined) writeFileSync(join(proc, String(pid), "smaps_rollup"), `Rss: 999999 kB\nPss:  ${pssKb} kB\n`);
  };
  mk(10, 1, 25_600, 51_200); // root: RSS 100 MB, PSS 50 MB
  mk(11, 10, 25_600, 30_720); // renderer: PSS 30 MB
  mk(12, 11, 2_560); // no smaps_rollup: RSS 10 MB
  mk(20, 1, 999_999, 999_999); // not in the tree
  assert.equal(treeRssMb(10, proc), 90);
  assert.equal(treeRssMb(undefined, proc), 0);
  assert.equal(treeRssMb(10, join(proc, "missing")), 0);
});
