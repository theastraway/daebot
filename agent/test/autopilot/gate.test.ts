import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PER_COMPANY_MAX, checkDecision, gate, kpiKey, namedRecipient, placeholderIn, unknownIdIn } from "../../src/autopilot/gate.ts";
import type { GateInput } from "../../src/autopilot/gate.ts";
import { BatchStore, batchConfig, batchTick, buildBatch } from "../../src/autopilot/batch.ts";
import type { Bounced, CompanyDecisions } from "../../src/autopilot/batch.ts";
import type { DigestEntry } from "../../src/autopilot/decisions.ts";

const kpiEntry = (id: string, title: string, kpi = "feed_visits", score = 10): DigestEntry =>
  ({ id, title: `KPI priority: ${title}`, theme: "kpi", items: 1, recommend: { pick: "decide", why: `today's KPI priority (${kpi}): the one step the team needs from you.` }, ageHours: 2, score, kpi: `kpi:${kpi}` });
const input = (title: string, to?: string, draft?: string, extra: Partial<GateInput> = {}): GateInput => ({ entry: kpiEntry("x0000000-0000", title), to, draft, ...extra });
const GOOD_DRAFT = "Andrew, the /start-here page gets a new orange button reading Calculate Your Edge, replacing the video tutorial. Reversible in one deploy.";

test("rule 1: unfilled placeholders are caught in drafts, recipients and asks", () => {
  for (const t of ["Dear [CEO Name],", "Hi [Owner's Name],", "```\n[The plan above]", "# this task remains open until manual completion", "N/A", "  n/a ", "TBD", "Hello {{first_name}}", "see above"]) {
    assert.ok(placeholderIn(t), `should flag: ${JSON.stringify(t)}`);
  }
  for (const t of ["See [the pricing page](https://m-i-n-d.ai/pricing) for details", "- [x] done", "curl -H \"x-health-key: <secret>\" https://hookandhalf.com/api/health", "Increases session time by 2.1s (MIND✓ #c5)", GOOD_DRAFT, ""]) {
    assert.equal(placeholderIn(t), undefined, `should pass: ${JSON.stringify(t)}`);
  }
  const v = checkDecision(input("Send CEO for final approval", "EarthMind CEO", `Subject: Approval\n\nDear [CEO Name],\n\n${GOOD_DRAFT}`));
  assert.equal(v.ok, false);
  assert.equal(!v.ok && v.rule, "placeholder");
  assert.match(!v.ok ? v.reason : "", /\[CEO Name\]/);
});

test("rule 2: a decision needs a named recipient, not the company's own team", () => {
  for (const to of ["Andrew Castaldi", "Andrew (CEO)", "Andrew (CEO) and Web Engineer", "Owner (EarthMind)", "Anthony", "ho@hoandhalf.com", "Jordan CEO", "Andrew's personal account (mention betters)"]) {
    assert.equal(namedRecipient(to, "EarthMind"), true, to);
  }
  for (const to of ["", "  ", "N/A", "coo", "CEO", "EarthMind CEO", "the CTO bot", "[Owner's Name]"]) {
    assert.equal(namedRecipient(to, "EarthMind"), false, to);
  }
  const v = checkDecision(input("Confirm 3 community partners", "coo", GOOD_DRAFT), "EarthMind");
  assert.equal(!v.ok && v.rule, "recipient");
  const none = checkDecision(input("Append segmentation guidance to CTAs", "", "Add a For Coaches and Course Creators subheader to every sign-up CTA on the site"), "KobeAI");
  assert.equal(!none.ok && none.rule, "recipient");
});

test("rule 3: a concrete action - no empty, thin or pointer-only drafts", () => {
  const empty = checkDecision(input("Owner Approval for Early Access CTA", "Andrew", ""));
  assert.equal(!empty.ok && empty.rule, "action");
  assert.match(!empty.ok ? empty.reason : "", /no draft/);
  const thin = checkDecision(input("Deploy segmented sign-up form", "Andrew (CEO)", "Form changes above ready for deployment"));
  assert.equal(!thin.ok && thin.rule, "action");
  const pointer = checkDecision(input("Deploy CTA", "Andrew", "The combined CTA and segment page updates described above are ready for the deploy"));
  assert.equal(!pointer.ok && pointer.rule, "action");
  const status = checkDecision(input("Get web team's deployment confirmation", "Andrew (CEO) and Web Engineer", "Form changes and CTA text ready, but deployment approval is pending"));
  assert.equal(!status.ok && status.rule, "action");
  assert.equal(checkDecision(input("Finalize /start-here changes", "Andrew Castaldi", GOOD_DRAFT)).ok, true);
  // a merged decision carries its content in its steps; a question carries it in the ask
  assert.equal(checkDecision({ entry: { ...kpiEntry("p", "Posts - 3 items"), theme: "outward" }, steps: [{ action: "Post 1 to X", to: "@gokobeai" }] }).ok, true);
  assert.equal(checkDecision({ entry: { ...kpiEntry("q", "Answer: which Zeffy URL is evergreen?"), theme: "questions" } }).ok, true);
});

test("rule 4: record ids that are not MIND ids are rejected", () => {
  assert.equal(unknownIdIn("confirm Luo's MIND entry #1324 is linked"), "MIND entry #1324");
  assert.ok(unknownIdIn("Finalize urgent criteria in document #1324"));
  assert.ok(unknownIdIn("Updated landing page optimizations in MIND #c15"));
  assert.ok(unknownIdIn("Baseline metrics stored in MIND #c12 for fallback"));
  assert.equal(unknownIdIn("see MIND doc 6d19ebd2 and PR #663"), undefined);
  assert.equal(unknownIdIn("Increases session time by 2.1s (MIND✓ #c5)"), undefined);
  assert.equal(unknownIdIn("MIND entry #4bafb2b9"), undefined);
  const v = checkDecision(input("Validate claims", "Anthony", "Verify Option B's $1,500 cost against procurement records and confirm Luo's MIND entry #1324 is linked to these memos."));
  assert.equal(!v.ok && v.rule, "unknown-id");
});

test("rule 5: one decision per company and KPI - the best is kept, the rest are merged into it", () => {
  const a = { company: "HookAndHalf", ref: "a", input: input("Send draft to Andrew", "Andrew Castaldi", GOOD_DRAFT) };
  const b = { company: "HookAndHalf", ref: "b", input: input("Finalize /start-here changes", "Andrew Castaldi", "Andrew, approve the pop-up tutorial on /start-here; it explains the odds calculator in three steps.") };
  const c = { company: "HookAndHalf", ref: "c", input: { ...input("Health check secret", "Andrew Castaldi", GOOD_DRAFT), entry: kpiEntry("h", "Health", "health") } };
  const d = { company: "KobeAI", ref: "d", input: input("Kobe visits", "Andrew", GOOD_DRAFT) }; // same KPI, other company: not a duplicate
  b.input.entry = { ...b.input.entry, id: "b0000000" };
  const r = gate([b, a, c, d]);
  assert.deepEqual(r.kept.map((k) => k.ref).sort(), ["a", "c", "d"]); // a has the fuller draft
  assert.deepEqual(r.merged.map((m) => [m.item.ref, m.into.ref]), [["b", "a"]]);
  assert.equal(kpiKey(a.input.entry), "feed_visits");
  assert.equal(kpiKey({ ...a.input.entry, kpi: undefined }), "feed_visits"); // read from the recommendation line too
});

test("rule 6: at most 5 decisions per company; the rest wait (not rejected)", () => {
  const items = Array.from({ length: 8 }, (_, n) => ({ company: "YSF", ref: n, input: { ...input(`Ask ${n}`, "Andrew Castaldi", GOOD_DRAFT), entry: kpiEntry(`y${n}`, `Ask ${n}`, `kpi_${n}`, 10 - n) } }));
  const r = gate(items);
  assert.equal(PER_COMPANY_MAX, 5);
  assert.deepEqual(r.kept.map((k) => k.ref), [0, 1, 2, 3, 4]);
  assert.deepEqual(r.waiting.map((k) => k.ref), [5, 6, 7]);
  assert.equal(r.rejected.length, 0);
});

/** The real Dec 11 owner batch (MIND to-do 330cce82, 25 decisions), as the companies queued them. */
function dec11(): CompanyDecisions[] {
  const mk = (owner: string, company: string, rows: [string, string, string, string | undefined, string | undefined][]): CompanyDecisions => ({
    owner, company, children: {}, setup: [],
    entries: rows.map(([id, kpi, title]) => kpiEntry(id, title, kpi)),
    drafts: Object.fromEntries(rows.map(([id, , , to, draft]) => [id, { to, draft }])),
  });
  return [
    mk("u_hook", "HookAndHalf", [
      ["5d334463", "health", "Set HEALTH_DETAIL_SECRET on the Vercel project hook-and-half and pull the function logs", "Andrew Castaldi (owner of the Vercel team theastraway)", "Health check on /api/health measured a transient HTTP 503 (endpoint is back to 200 ok as of Dec 1). To pin the cause next time: 1) set HEALTH_DETAIL_SECRET in the Vercel project, 2) after any KPI failure run curl -H \"x-health-key: <secret>\" https://hookandhalf.com/api/health?deep=1"],
      ["78a2f2fd", "feed_visits", "Updated landing page optimizations in MIND #c15", undefined, undefined],
      ["1d9fd362", "feed_visits", "Send draft to Andrew Castaldi", "Andrew Castaldi (ho@hoandhalf.com)", "# Landing Page Changes for New Visitors (Owner Approval Required)\n1. **Pop-up Tutorial** (live on `/start-here`): Teaches odds/pricing calculator features. Increases session time by 2.1s (MIND✓ #c5)\n2. **New CTA Button**: \"Calculate Your Edge\" (bold orange, #FF6B35)\n3. **Remove Video Tutorial**"],
      ["520653dc", "feed_visits", "Finalize changes to ` start-here` thr", undefined, undefined],
      ["9e16d53d", "feed_visits", "Finalize and schedule deployment of ` start-here` changes", "Andrew Castaldi (ho@hoandhalf.com)", "# Approval Required: `/start-here` Page Optimizations\n1. Developer implementation of pop-up tutorial and CTA adjustments\n2. Andrew Castaldi's legal review\n- Changes are reversible\n- Baseline metrics stored in MIND #c12 for fallback"],
    ]),
    mk("u_ysf", "YSF", [["5fb93ad8", "commits", "Ask Andrew Castaldi for three confirmations: Zeffy evergreen URL, PayPal Giving Fund live status", "Andrew Castaldi", "Andrew - we're building an on-page Zeffy donation embed for ysflabs.org to keep donors on-site. I need three confirmations before the PR merges: (1) the Zeffy evergreen donation URL, (2) whether the PayPal Giving Fund campaign is live, (3) which giving ladder values are canonical."]]),
    mk("u_mind", "MIND", [["f5ef4186", "grow-mind-to-1-000-paying-users", "Confirm which pricing tier set is canonical approved $29 $149 $299 vs live $49 $249 $599", undefined, "The approved MIND Pricing Decision 2026-10-17 set pricing at $29/$149/$299 for Plus/Pro/Max. The live site shows $49/$249/$599. These conflict. Decide which is canonical."]]),
    mk("u_astra", "AstraHQ", [
      ["c8cb3ca2", "decisions", "Read and respond to the three decision memos above", "Anthony", "Decision Memo 1: Approve Pricing Sheet v1.3? (recommended: yes, as drafted). Decision Memo 2: Connect mailbox, community channels, and analytics? (recommended: yes, all three). Decision Memo 3: Approve Brand Voice Guide v1 and social posts? (recommended: yes)."],
      ["08c4346f", "decisions", "Validate UNVERIFIED claims and confirm memo file inclusion", "Anthony", "\"Verify Option B's $1,500 cost against procurement records and confirm Luo's MIND entry #1324 is linked to these memos before Anthony approves.\""],
      ["78f5a91d", "decisions", "Finalize \"urgent\" criteria definition in document #1324 and merge memos", "coo", undefined],
    ]),
    mk("u_earth", "EarthMind", [
      ["1b435df5", "pick-the-first-paying-audience-and-busin", "Approve one audience-offer-price combination from the 4 price hypotheses and 3 candidate audiences", "Owner (EarthMind)", "The CEO held decision memo (graded 7.5/10) can be revised and resubmitted for approval, or the owner can write a new directive"],
      ["81eab3cd", "pick-the-first-paying-audience-and-busin", "Send CEO approval memo", undefined, "# this task remains open until manual completion"],
      ["3eccd143", "pick-the-first-paying-audience-and-busin", "Send CEO for final approval", "EarthMind CEO", "Subject: EarthMind Business Model Approval - Satellite Viewers\n\nDear [CEO Name],\n\nPer the board's Cycle 2026-12-10 direction, I propose adopting Option 2: Real estate developers in Westchester, monthly API access, $1,800/month."],
      ["5586946f", "feed_visits", "Confirm 3 community partners and technical requirements from CEO", "CEO", "N/A"],
    ]),
    mk("u_kobe", "KobeAI", [
      ["8f4ef953", "feed_early_access_signups", "Owner Approval for Early Access CTA", undefined, undefined],
      ["8b9e43a8", "feed_early_access_signups", "Review and approve homepage purchasing page CTA text and placement", "Owner (via email draft in mailbox)", "Subject: Action Required: Early Access CTA Approval\n\nHi [Owner's Name],\n\nThe early access signup goal is 5 points behind. I've drafted two CTA texts for the homepage and pricing page."],
      ["35247fcb", "feed_early_access_signups", "Append segmentation guidance to KobeAI CTAs", undefined, "Add \"For Coaches/Course Creators\" subheader to all sign-up CTAs"],
      ["dbd51f80", "feed_early_access_signups", "Deploy segmented sign-up form", "Andrew (CEO)", "Form changes above ready for deployment"],
      ["1fe9e9ab", "feed_early_access_signups", "Deploy segmented CTA and landing pages", "Andrew (CEO)", "Combined CTA and segment page updates above"],
      ["92aa1fce", "feed_early_access_signups", "Get web team's build and deployment confirmation", "Andrew (CEO) and Web Engineer", "Form changes and CTA text ready, but deployment approval is pending"],
      ["1f6d3d79", "feed_early_access_signups", "Early Access Signups Growth Plan", undefined, undefined],
      ["f4ce8878", "feed_early_access_signups", "Finalize flag approval and deploy CTA to app", "Andrew", "N/A"],
      ["82105966", "feed_early_access_signups", "Address unverified flag status and CTA deployment", "Andrew", undefined],
    ]),
    mk("u_wick", "WickAndEdge", [["e67ca18a", "feed_visits", "Submit revised plan to Andrew Castaldi for approval", "Andrew Castaldi", "```\n[The plan above]"]]),
    mk("u_ac2", "ACsquared", [["a60c0fc2", "new-leads-in-mind-per-brand-projects-bra", "Ask Andrew Castaldi to confirm the correct lead folder structure per brand", "Andrew's personal account (mention betters)", undefined]]),
  ];
}

test("the real Dec 11 batch: 25 decisions in, only approvable ones out - 0 placeholders, 0 duplicates, <= 5 per company", () => {
  const cos = dec11();
  assert.equal(cos.flatMap((c) => c.entries).length, 25);
  const b = buildBatch(cos, { max: 25, label: "Fri, Dec 11" });
  const kept = b.decisions.map((d) => d.members[0]!.todoId).sort();
  assert.deepEqual(kept, ["1b435df5", "1d9fd362", "5d334463", "5fb93ad8", "c8cb3ca2"]);
  assert.equal(b.decisions.length + b.bounced.length, 25); // nothing lost: every one is posted or sent back with a reason
  for (const d of b.decisions) assert.equal(placeholderIn(d.body.replace(/^\*\*.*\*\*$/m, "")), undefined, d.body);
  const per = new Map<string, number>();
  for (const d of b.decisions) per.set(d.company, (per.get(d.company) ?? 0) + 1);
  assert.ok([...per.values()].every((n) => n <= 5));
  // one decision per company + KPI
  const keys = b.decisions.map((d) => `${d.company}:${/KPI priority/.test(d.title) ? d.body.match(/KPI priority \(([^)]+)\)/)?.[1] : d.title}`);
  assert.equal(new Set(keys).size, keys.length);
  // every Kobe ask is junk as written: none reaches the owner, all 9 go back with a reason
  assert.equal(b.bounced.filter((x) => x.company === "KobeAI").length, 9);
  const why = Object.fromEntries(b.bounced.map((x) => [x.todoId, x.rule]));
  assert.equal(why["3eccd143"], "placeholder"); // Dear [CEO Name]
  assert.equal(why["81eab3cd"], "placeholder"); // this task remains open
  assert.equal(why["8b9e43a8"], "placeholder"); // Hi [Owner's Name]
  assert.equal(why["e67ca18a"], "placeholder"); // [The plan above]
  assert.equal(why["08c4346f"], "unknown-id");  // MIND entry #1324
  assert.equal(why["78a2f2fd"], "unknown-id");  // MIND #c15
  assert.equal(why["78f5a91d"], "unknown-id");  // document #1324
  assert.equal(why["f5ef4186"], "recipient");   // nobody named
  assert.equal(why["dbd51f80"], "action");      // "Form changes above ready for deployment"
  assert.match(b.description, /quality gate sent 20 more back/);
});

test("batchTick: the gate's rejects go back to the teams (bounce), never into the owner's batch", async () => {
  const todos = new Map<string, Record<string, unknown>>();
  let n = 0;
  const mind = (owner: string) => async (tool: string, args: Record<string, unknown>) => {
    if (args.action === "create") { const id = `t${++n}-0000-0000`; todos.set(id, { ...args, owner }); return { todo_id: id }; }
    if (args.action === "decide") { const id = `c${++n}-0000-0000`; return { id, comment_id: id, todo_id: args.todo_id }; }
    return { ok: true };
  };
  const bounced: Bounced[] = [];
  const r = await batchTick({
    config: batchConfig(JSON.stringify({ anthonyjconti: { groups: ["g"], projectId: "ab079b89-2567-4ab6-96e7-85c9d716a0a0", hour: 0 } })),
    store: new BatchStore(mkdtempSync(join(tmpdir(), "gate-"))), tz: "UTC", now: () => Date.UTC(2026, 11, 12, 14),
    ownerOf: (u) => `u_${u}`, canCall: () => true,
    companies: () => dec11().map((c) => ({ owner: c.owner, company: c.company, group: "g" })),
    decisions: async (owner) => dec11().find((c) => c.owner === owner)!,
    mind, record: async () => true,
    bounce: async (b) => { bounced.push(b); return true; },
  });
  assert.ok(r[0]!.created);
  const batch = todos.get(r[0]!.created!)!;
  assert.match(String(batch.title), /5 decisions across 4 companies/);
  assert.equal(bounced.length, 20);
  assert.ok(bounced.every((b) => b.reason.length > 10));
  const dup = bounced.filter((b) => b.mergedInto);
  assert.ok(dup.every((b) => b.rule === "duplicate"));
});
