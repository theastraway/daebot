import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PER_COMPANY_MAX, angleFillIn, checkDecision, gate, kpiKey, namedRecipient, placeholderIn, unknownIdIn } from "../../src/autopilot/gate.ts";
import type { GateInput } from "../../src/autopilot/gate.ts";
import { BatchStore, batchConfig, batchTick, buildBatch } from "../../src/autopilot/batch.ts";
import type { Bounced, CompanyDecisions } from "../../src/autopilot/batch.ts";
import type { DigestEntry } from "../../src/autopilot/decisions.ts";

const kpiEntry = (id: string, title: string, kpi = "feed_visits", score = 10): DigestEntry =>
  ({ id, title: `KPI priority: ${title}`, theme: "kpi", items: 1, recommend: { pick: "decide", why: `today's KPI priority (${kpi}): the one step the team needs from you.` }, ageHours: 2, score, kpi: `kpi:${kpi}` });
const input = (title: string, to?: string, draft?: string, extra: Partial<GateInput> = {}): GateInput => ({ entry: kpiEntry("x0000000-0000", title), to, draft, ...extra });
const GOOD_DRAFT = "Dana, the /start-here page gets a new orange button reading Calculate Your Edge, replacing the video tutorial. Reversible in one deploy.";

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

// Dec 13 2026 (to-do 7f0b778d): both of these passed the gate into the real owner batch 5191cc67.
const KOBE_ENTITY = `Reply "approve path" plus the entity line: "Kobe AI is offered by <registered entity name, state, type>; mailing address: <street, city, state, ZIP>; governed by the laws of <state>"; plus refund answer (any refund beyond the 14-day kit policy: yes/no).`;
const AC2_LLC = "Approve AC2 holding-LLC formation in New York through LegalZoom. State fees $250 ($200 Articles + $50 Certificate of Publication, dos.ny.gov/fee-schedules). Pay from: <owner to name the account>. Signature on the filing: Anthony Conti.";

test("rule 1: single-angle-bracket fill-ins are caught, HTML, markup and autolinks are not", () => {
  assert.equal(placeholderIn(AC2_LLC), "<owner to name the account>");
  assert.equal(placeholderIn(KOBE_ENTITY), "<registered entity name, state, type>");
  for (const t of ["Hi <first name>, thanks for", "Ship to <street, city, state, ZIP>", "Signed, <Owner Name>", "Use <the account you pay rent from> for this", "cp <source file> /tmp", "<select the plan you want>", "<insert link here>"]) {
    assert.ok(angleFillIn(t), `should flag: ${JSON.stringify(t)}`);
    assert.ok(placeholderIn(t), `placeholderIn should flag: ${JSON.stringify(t)}`);
  }
  const HERO = `Replace the hero section with:\n<section class="hero" id="top">\n  <h1>Coach smarter with Kobe AI</h1><br>\n  <p>Built for coaches.<br/>No setup.</p>\n  <form action="/api/waitlist" method="post" class='cta'>\n    <input type="email" name="email" placeholder="you@studio.com" required>\n    <button type="submit" disabled>Join the waitlist</button>\n  </form>\n  <a href=https://kobe.ai/start target="_blank" rel="noopener">Start</a>\n  <div class="x" data-variant="b"></div><!-- variant b, owner approved -->\n</section>`;
  for (const t of [HERO, "<form ...>", "<a href=...>", "<br>", "<div class=\"x\">", "</div>", "<img src=\"/hero.png\" alt=\"Kobe hero\" />",
    "<my-widget size=\"lg\" open>", "<Card.Body className={styles.card} {...props}>", "<Button variant=\"primary\" onClick={go}>",
    "Docs: <https://kobe.ai/docs/start here>", "Reply to <andrew@acsquared.com>", "<mailto:ops@hookandhalf.com>", "<https://m-i-n-d.ai/pricing>",
    "curl -H \"x-health-key: <secret>\" https://hookandhalf.com/api/health", "if a < b and c > d then stop", "x <- 3; y -> 4", "<<x>> is mustache, handled elsewhere"]) {
    assert.equal(angleFillIn(t), undefined, `should pass: ${JSON.stringify(t)}`);
  }
  assert.equal(placeholderIn(HERO), undefined);
  // an approval with a fill-in goes back to the team, with a reason that says how to fix it
  const v = checkDecision(input("Approve the AC2 holding-LLC formation budget", "Anthony Conti", AC2_LLC), "ACsquared");
  assert.equal(!v.ok && v.rule, "placeholder");
  assert.match(!v.ok ? v.reason : "", /<owner to name the account>.*from MIND, or ask the owner for it as a question/);
  // an HTML draft is not held
  assert.equal(checkDecision(input("Ship the new hero section", "kobe.ai site", HERO), "KobeAI").ok, true);
});

test("rule 1: a question to the owner may carry <fill-ins> (they are what he answers); an approval or recipient may not", () => {
  const q = (title: string, draft: string, to = "Anthony"): GateInput => ({ entry: { ...kpiEntry("q0000000-0000", title), title, theme: "questions", kpi: undefined }, to, draft });
  assert.equal(checkDecision(q("Supply the Kobe AI legal entity line", KOBE_ENTITY), "KobeAI").ok, true);
  // other placeholders still fail in a question
  const b = checkDecision(q("Supply the entity line", "Dear [CEO Name], please send the entity line"), "KobeAI");
  assert.equal(!b.ok && b.rule, "placeholder");
  // a fill-in in the recipient is never an answer form
  const r = checkDecision(q("Supply the entity line", KOBE_ENTITY, "<owner to name the account>"), "KobeAI");
  assert.equal(!r.ok && r.rule, "placeholder");
  // the same Kobe text as an approval ("Approve the ordered critical path ...") is sent back
  const a = checkDecision(input("Approve the ordered critical path top-to-bottom", "Andrew Castaldi", KOBE_ENTITY), "KobeAI");
  assert.equal(!a.ok && a.rule, "placeholder");
  assert.equal(placeholderIn(KOBE_ENTITY, { fillIns: true }), undefined);
});

test("rule 2: a decision needs a named recipient, not the company's own team", () => {
  for (const to of ["Dana Rivera", "Dana (CEO)", "Dana (CEO) and Web Engineer", "Owner (EarthMind)", "Anthony", "ho@hoandhalf.com", "Jordan CEO", "Dana's personal account (mention betters)"]) {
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
  const empty = checkDecision(input("Owner Approval for Early Access CTA", "Dana", ""));
  assert.equal(!empty.ok && empty.rule, "action");
  assert.match(!empty.ok ? empty.reason : "", /no draft/);
  const thin = checkDecision(input("Deploy segmented sign-up form", "Dana (CEO)", "Form changes above ready for deployment"));
  assert.equal(!thin.ok && thin.rule, "action");
  const pointer = checkDecision(input("Deploy CTA", "Dana", "The combined CTA and segment page updates described above are ready for the deploy"));
  assert.equal(!pointer.ok && pointer.rule, "action");
  const status = checkDecision(input("Get web team's deployment confirmation", "Dana (CEO) and Web Engineer", "Form changes and CTA text ready, but deployment approval is pending"));
  assert.equal(!status.ok && status.rule, "action");
  assert.equal(checkDecision(input("Finalize /start-here changes", "Dana Rivera", GOOD_DRAFT)).ok, true);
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
  const a = { company: "HookAndHalf", ref: "a", input: input("Send draft to Dana", "Dana Rivera", GOOD_DRAFT) };
  const b = { company: "HookAndHalf", ref: "b", input: input("Finalize /start-here changes", "Dana Rivera", "Dana, approve the pop-up tutorial on /start-here; it explains the odds calculator in three steps.") };
  const c = { company: "HookAndHalf", ref: "c", input: { ...input("Health check secret", "Dana Rivera", GOOD_DRAFT), entry: kpiEntry("h", "Health", "health") } };
  const d = { company: "KobeAI", ref: "d", input: input("Company K visits", "Dana", GOOD_DRAFT) }; // same KPI, other company: not a duplicate
  b.input.entry = { ...b.input.entry, id: "b0000000" };
  const r = gate([b, a, c, d]);
  assert.deepEqual(r.kept.map((k) => k.ref).sort(), ["a", "c", "d"]); // a has the fuller draft
  assert.deepEqual(r.merged.map((m) => [m.item.ref, m.into.ref]), [["b", "a"]]);
  assert.equal(kpiKey(a.input.entry), "feed_visits");
  assert.equal(kpiKey({ ...a.input.entry, kpi: undefined }), "feed_visits"); // read from the recommendation line too
});

test("rule 6: at most 5 decisions per company; the rest wait (not rejected)", () => {
  const items = Array.from({ length: 8 }, (_, n) => ({ company: "Company Y", ref: n, input: { ...input(`Ask ${n}`, "Dana Rivera", GOOD_DRAFT), entry: kpiEntry(`y${n}`, `Ask ${n}`, `kpi_${n}`, 10 - n) } }));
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
      ["5d334463", "health", "Set HEALTH_DETAIL_SECRET on the Vercel project hook-and-half and pull the function logs", "Dana Rivera (owner of the Vercel team theastraway)", "Health check on /api/health measured a transient HTTP 503 (endpoint is back to 200 ok as of Dec 1). To pin the cause next time: 1) set HEALTH_DETAIL_SECRET in the Vercel project, 2) after any KPI failure run curl -H \"x-health-key: <secret>\" https://hookandhalf.com/api/health?deep=1"],
      ["78a2f2fd", "feed_visits", "Updated landing page optimizations in MIND #c15", undefined, undefined],
      ["1d9fd362", "feed_visits", "Send draft to Dana Rivera", "Dana Rivera (ho@hoandhalf.com)", "# Landing Page Changes for New Visitors (Owner Approval Required)\n1. **Pop-up Tutorial** (live on `/start-here`): Teaches odds/pricing calculator features. Increases session time by 2.1s (MIND✓ #c5)\n2. **New CTA Button**: \"Calculate Your Edge\" (bold orange, #FF6B35)\n3. **Remove Video Tutorial**"],
      ["520653dc", "feed_visits", "Finalize changes to ` start-here` thr", undefined, undefined],
      ["9e16d53d", "feed_visits", "Finalize and schedule deployment of ` start-here` changes", "Dana Rivera (ho@hoandhalf.com)", "# Approval Required: `/start-here` Page Optimizations\n1. Developer implementation of pop-up tutorial and CTA adjustments\n2. Dana Rivera's legal review\n- Changes are reversible\n- Baseline metrics stored in MIND #c12 for fallback"],
    ]),
    mk("u_ysf", "Company Y", [["5fb93ad8", "commits", "Ask Dana Rivera for three confirmations: Zeffy evergreen URL, PayPal Giving Fund live status", "Dana Rivera", "Dana - we're building an on-page Zeffy donation embed for ysflabs.org to keep donors on-site. I need three confirmations before the PR merges: (1) the Zeffy evergreen donation URL, (2) whether the PayPal Giving Fund campaign is live, (3) which giving ladder values are canonical."]]),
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
      ["dbd51f80", "feed_early_access_signups", "Deploy segmented sign-up form", "Dana (CEO)", "Form changes above ready for deployment"],
      ["1fe9e9ab", "feed_early_access_signups", "Deploy segmented CTA and landing pages", "Dana (CEO)", "Combined CTA and segment page updates above"],
      ["92aa1fce", "feed_early_access_signups", "Get web team's build and deployment confirmation", "Dana (CEO) and Web Engineer", "Form changes and CTA text ready, but deployment approval is pending"],
      ["1f6d3d79", "feed_early_access_signups", "Early Access Signups Growth Plan", undefined, undefined],
      ["f4ce8878", "feed_early_access_signups", "Finalize flag approval and deploy CTA to app", "Dana", "N/A"],
      ["82105966", "feed_early_access_signups", "Address unverified flag status and CTA deployment", "Dana", undefined],
    ]),
    mk("u_wick", "WickAndEdge", [["e67ca18a", "feed_visits", "Submit revised plan to Dana Rivera for approval", "Dana Rivera", "```\n[The plan above]"]]),
    mk("u_ac2", "ACsquared", [["a60c0fc2", "new-leads-in-mind-per-brand-projects-bra", "Ask Dana Rivera to confirm the correct lead folder structure per brand", "Dana's personal account (mention betters)", undefined]]),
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
  // every Company K ask is junk as written: none reaches the owner, all 9 go back with a reason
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
