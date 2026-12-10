// Company autopilot, the measure step's KPI feeds (Dec 10 2026): a company site exposes aggregate business counts (visits, signups) at
// GET <feed> -> {"kpis":[{key,label,value}]}. The bearer secret lives only in the gateway env, bound to one owner and one host.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanSources, compareGoals, feedFor, feedSecretFor, measure, missingOf, priorityOf, snapshotDoc, KPI_MAX } from "../../src/autopilot/kpi.ts";
import type { KpiDeps } from "../../src/autopilot/kpi.ts";
import { feedSecretOf } from "../../src/gateway/autopilot.ts";

const NOW = Date.parse("2026-12-10T13:00:30Z");
const SECRET = "wek_0123456789abcdef0123456789abcdef";
const FEED = { window: "7d", from: "2026-12-04", to: "2026-12-10", truncated: false, kpis: [
  { key: "visits", label: "Home page visits, last 7 days", value: 41 },
  { key: "calculator_users", label: "Calculator users, last 7 days", value: 9 },
  { key: "signups", label: "Waitlist signups, last 7 days", value: 2 },
  { key: "plan_downloads", label: "Plan downloads, last 7 days", value: 1 },
] };

function deps(o: { secret?: (url: string) => string | undefined; seen?: { url: string; auth: string | null }[]; status?: number } = {}): KpiDeps {
  return {
    now: () => NOW,
    resolve: async () => ["76.76.21.21"],
    feedSecret: o.secret,
    fetch: (async (u: string, init?: RequestInit) => {
      const auth = new Headers(init?.headers).get("authorization");
      o.seen?.push({ url: u, auth });
      if (init?.method && init.method !== "GET") throw new Error("not a GET");
      if (u === "https://initech.com/") return new Response("<html>", { status: 200 });
      if (u === "https://initech.com/api/kpi") {
        if (o.status) return new Response("{}", { status: o.status });
        return auth === `Bearer ${SECRET}` ? new Response(JSON.stringify(FEED), { status: 200 }) : new Response('{"error":"unauthorized"}', { status: 401 });
      }
      throw new Error("connect ECONNREFUSED");
    }) as typeof fetch,
  };
}

const ENV = JSON.stringify({ WickAndEdge: { "initech.com": SECRET } });

test("feedSecretFor: only the named owner, only the exact host, only https; bad JSON or a short secret is no secret", () => {
  assert.equal(feedSecretFor(ENV, "WickAndEdge", "https://initech.com/api/kpi"), SECRET);
  assert.equal(feedSecretFor(ENV, "wickandedge", "https://initech.com/api/kpi"), SECRET, "owner is case-insensitive");
  assert.equal(feedSecretFor(ENV, "KobeAI", "https://initech.com/api/kpi"), undefined, "another company never gets it");
  assert.equal(feedSecretFor(ENV, "WickAndEdge", "https://evil.example/api/kpi"), undefined, "never sent to a host the company chose");
  assert.equal(feedSecretFor(ENV, "WickAndEdge", "https://api.initech.com/api/kpi"), undefined, "exact host only");
  assert.equal(feedSecretFor(ENV, "WickAndEdge", "http://initech.com/api/kpi"), undefined);
  assert.equal(feedSecretFor("{nope", "WickAndEdge", "https://initech.com/api/kpi"), undefined);
  assert.equal(feedSecretFor(JSON.stringify({ WickAndEdge: { "initech.com": "short" } }), "WickAndEdge", "https://initech.com/api/kpi"), undefined);
  assert.equal(feedSecretFor(undefined, "WickAndEdge", "https://initech.com/api/kpi"), undefined);
});

test("cleanSources keeps at most 2 safe feeds and refuses unsafe ones", () => {
  const c = cleanSources({ feeds: [{ label: "site", url: "https://initech.com/api/kpi" }, "https://127.0.0.1/kpi", "http://x.com/kpi", "https://a.example/k", "https://b.example/k"] });
  assert.deepEqual(c.feeds, [{ label: "site", url: "https://initech.com/api/kpi" }, { label: "a.example", url: "https://a.example/k" }]);
});

test("measure reads a feed with its bearer: up to 3 business KPIs, kept over on-target internal KPIs; the secret is in no output", async () => {
  const seen: { url: string; auth: string | null }[] = [];
  const d = deps({ seen, secret: (u) => feedSecretFor(ENV, "WickAndEdge", u) });
  const src = cleanSources({ sites: ["https://initech.com"], feeds: [{ label: "initech.com", url: "https://initech.com/api/kpi" }] });
  const snap = await measure(d, "WickAndEdge", src, [], new AbortController().signal);
  const by = Object.fromEntries(snap.values.map((v) => [v.key, v]));
  assert.equal(by.feed_visits.value, 41);
  assert.equal(by.feed_calculator_users.value, 9);
  assert.equal(by.feed_signups.value, 2);
  assert.equal(by.feed_plan_downloads, undefined, "at most 3 KPIs per feed");
  assert.ok(snap.values.length <= KPI_MAX);
  // board KPIs on target (decisions 0) give way to the feed's business numbers
  assert.deepEqual(snap.values.map((v) => v.key).slice(0, 4), ["site", "feed_visits", "feed_calculator_users", "feed_signups"]);
  assert.equal(seen.find((s) => s.url.endsWith("/api/kpi"))?.auth, `Bearer ${SECRET}`);
  assert.equal(seen.find((s) => s.url === "https://initech.com/")?.auth, null, "the secret goes only to the feed");
  const doc = snapshotDoc(snap, "2026-12-10 08:00", [], undefined, [], { at: NOW - 86_400_000, values: [{ key: "feed_visits", value: 30 }] });
  assert.match(doc, /Home page visits, last 7 days \| 41 \(was 30\)/);
  assert.ok(!JSON.stringify(snap).includes(SECRET) && !doc.includes(SECRET));
});

test("a feed with no secret for this company, a refused secret or a broken feed is a read note, never an exception", async () => {
  const src = cleanSources({ feeds: ["https://initech.com/api/kpi"] });
  const none = await measure(deps({ secret: (u) => feedSecretFor(ENV, "KobeAI", u) }), "KobeAI", src, [], new AbortController().signal);
  assert.ok(!none.values.some((v) => v.key.startsWith("feed_")));
  assert.match(none.errors.join(" "), /HTTP 401 \(the feed needs a secret; none is set/);
  const refused = await measure(deps({ secret: () => "wrong-secret-0123456789" }), "WickAndEdge", src, [], new AbortController().signal);
  assert.match(refused.errors.join(" "), /the feed secret was refused/);
  const down = await measure(deps({ status: 503, secret: () => SECRET }), "WickAndEdge", src, [], new AbortController().signal);
  assert.match(down.errors.join(" "), /HTTP 503/);
});

test("goals: a visits/signups goal row is answered by the feed, so it no longer needs a source or a baseline item", async () => {
  const goals = `| KPI | Current | Target |\n|---|---|---|\n| Unique visits per week | UNKNOWN | 500 |\n| Waitlist signups per week | UNKNOWN | 25 |\n| Revenue | UNKNOWN | $0 during launch |`;
  const snap = await measure(deps({ secret: (u) => feedSecretFor(ENV, "WickAndEdge", u) }), "WickAndEdge", cleanSources({ feeds: ["https://initech.com/api/kpi"] }), [], new AbortController().signal);
  const checks = compareGoals(snap, goals);
  assert.equal(checks[0].kpi?.key, "feed_visits");
  assert.equal(checks[0].needsSource, false);
  assert.match(checks[0].line, /measured 41 \(initech.com KPI feed \(read-only\)\); goal target 500; measured/);
  assert.equal(checks[1].kpi?.key, "feed_signups");
  assert.equal(checks[2].needsSource, true, "revenue still has no source");
  assert.deepEqual(missingOf({}, checks), ["revenue"]);
  // with every internal KPI on target, the baseline goes to the goal that is still unmeasured (revenue), not to visits or signups
  const onTarget = { ...snap, values: snap.values.filter((v) => v.key.startsWith("feed_")) };
  const pri = priorityOf(onTarget, compareGoals(onTarget, goals));
  assert.match(pri?.line ?? "", /Goal "Revenue"/);
  assert.equal(feedFor({ kpi: "Paying customers", current: "", target: "" }, snap.values), undefined);
});

test("the gateway looks the secret up by the company's MIND username, not the internal u_ owner id (Dec 10 live 401)", () => {
  const d = { kpiFeedSecrets: ENV, username: (o: string) => (o === "u_wick" ? "WickAndEdge" : o === "u_kobe" ? "KobeAI" : "?") };
  assert.equal(feedSecretOf(d, "u_wick", "https://initech.com/api/kpi"), SECRET);
  assert.equal(feedSecretOf(d, "u_kobe", "https://initech.com/api/kpi"), undefined);
  assert.equal(feedSecretOf(d, "u_wick", "https://evil.example/api/kpi"), undefined);
});
