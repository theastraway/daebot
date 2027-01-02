import { test } from "node:test";
import assert from "node:assert/strict";
import { canvasClaim, falseAllClear, findClaims, markUnconfirmed, receiptGate, idleClaim, sentClaim, sourceProblems, validReceipts } from "../../src/kernel/receipt.ts";
import { dropRecheckTalk, routineTask } from "../../src/loop.ts";
import { rec, state } from "./helpers.ts";

const surf = rec("c1", "web_fetch", { url: "https://x" }, { receipt: "surface" });
const m1 = rec("c2", "mind_query", { query: "what is Leo" }, { receipt: "mind" });
const m2 = rec("c3", "mind_query", { query: "Leo agent card details" }, { receipt: "mind" });
const pre = (draft: string, calls = [surf, m1, m2]) => receiptGate.preAnswer!(state({ calls }), draft);

test("receipt: plain chatty answer allowed", () => {
  assert.equal(pre("Sure, here is how that works. The function takes two arguments."), undefined);
});
test("receipt: completion claim without receipt blocked, one-line reason", () => {
  const v = pre("The page is done.");
  assert.equal(v?.action, "block");
  assert.equal(v?.reason, "claim 'done' has no valid receipt: run a check and cite it as SURFACE✓ #cN");
  assert.ok(!v!.reason.includes("\n"));
});
test("receipt: valid SURFACE receipt passes", () => {
  assert.equal(pre("The page is deployed.\nSURFACE✓ #c1 fetched the page and saw it"), undefined);
});
test("receipt: valid MIND receipt passes a fact claim", () => {
  assert.equal(pre("Price is $49.\nMIND✓ #c2 pricing doc"), undefined);
});
test("receipt: nonexistent id blocked", () => {
  const v = pre("It is built.\nSURFACE✓ #c9 looked");
  assert.equal(v?.action, "block");
  assert.match(v!.reason, /#c9 is not a call from this chat/); // MIND receipts carry across turns (#391): the scope is the chat
});
test("receipt: receipt from previous turn blocked", () => {
  const old = rec("c1", "web_fetch", {}, { receipt: "surface" });
  const s = state({ calls: [], allCalls: [old] });
  assert.equal(receiptGate.preAnswer!(s, "It is shipped.\nSURFACE✓ #c1 saw it")?.action, "block");
});
test("receipt: MIND✓ citing a surface call blocked", () => {
  const v = pre("It is fixed.\nMIND✓ #c1 checked");
  assert.equal(v?.action, "block");
  assert.match(v!.reason, /surface call, not mind/);
});
test("receipt: SURFACE✓ citing a mind call blocked", () => {
  assert.equal(pre("It is fixed.\nSURFACE✓ #c2 checked")?.action, "block");
});
test("receipt: failed call receipt invalid", () => {
  const bad = rec("c1", "web_fetch", {}, { receipt: "surface", ok: false });
  assert.equal(pre("It is live.\nSURFACE✓ #c1 saw it", [bad])?.action, "block");
});
test("receipt: call without receipt kind invalid", () => {
  const plain = rec("c1", "bash", {});
  assert.equal(pre("It is working.\nSURFACE✓ #c1 ran", [plain])?.action, "block");
});
test("receipt: claim inside code fence ignored", () => {
  assert.equal(pre("Example output:\n```\nStatus: done and deployed, $5, bob@x.com\n```\nThat is the format."), undefined);
});
test("receipt: claim inside inline code or quotes ignored", () => {
  assert.equal(pre("Set the flag to `done` when needed."), undefined);
  assert.equal(pre('He said "it is done" yesterday.'), undefined);
});
test("receipt: questions ignored", () => {
  assert.equal(pre("Is it deployed? Are we ready? Does it cost $5?"), undefined);
});
test("receipt: negative claim with one query blocked", () => {
  const v = pre("That feature doesn't exist.\nMIND✓ #c2 searched", [m1]);
  assert.equal(v?.action, "block");
  assert.match(v!.reason, /negative claim/);
});
test("receipt: negative claim with two differently worded queries allowed", () => {
  assert.equal(pre("That feature doesn't exist.\nMIND✓ #c2 searched twice"), undefined);
});
test("receipt: same query twice does not satisfy negative claim", () => {
  const dup = rec("c3", "mind_query", { query: "  WHAT is leo " }, { receipt: "mind" });
  assert.equal(pre("There is no such card.\nMIND✓ #c2 searched", [m1, dup])?.action, "block");
});
test("receipt: list_bare satisfies negative claim", () => {
  const bare = rec("c1", "mind_agents", { action: "list", list_bare: true }, { receipt: "mind" });
  assert.equal(pre("There is no such agent.\nMIND✓ #c1 bare list", [bare]), undefined);
});
test("receipt: negative claim with no receipt line blocked even with queries", () => {
  assert.equal(pre("I can't find that, it is not available.")?.action, "block");
});
test("receipt: email claim without receipt blocked", () => {
  assert.equal(pre("Reach him at jordan@vandelay.org")?.action, "block");
});
test("receipt: price, percent, id, phone claims blocked", () => {
  assert.equal(pre("It costs $1,200.50 a month.")?.action, "block");
  assert.equal(pre("Accuracy is 87%.")?.action, "block");
  assert.equal(pre("The id is 13b0693d.")?.action, "block");
  assert.equal(pre("Call 603-555-1234 today.")?.action, "block");
});
test("receipt: curly apostrophe negatives detected", () => {
  assert.equal(pre("It doesn’t exist.")?.action, "block");
});
test("receipt: word boundaries (undone, alive do not trigger)", () => {
  assert.equal(pre("Leave it undone for now, and keep the alive process."), undefined);
});
test("receipt: receipt lines themselves are not claims", () => {
  assert.equal(pre("Here you go.\nSURFACE✓ #c1 page shows it is live and done"), undefined);
});
test("receipt: receipt inside a code fence does not count", () => {
  assert.equal(pre("It is done.\n```\nSURFACE✓ #c1 saw\n```")?.action, "block");
});
test("receipt: multiple receipts, one valid is enough", () => {
  assert.equal(pre("It is merged.\nSURFACE✓ #c9 bogus\nSURFACE✓ #c1 real"), undefined);
});
test("findClaims: kinds and text", () => {
  const c = findClaims("It is deployed. There is no card. Email a@b.co. Is it done?");
  assert.deepEqual(c.map((x) => x.kind).sort(), ["completion", "fact", "negative"]);
});
test("validReceipts: reports validity and reasons", () => {
  const r = validReceipts("MIND✓ #c2 x\nMIND✓ #c1 y\nSURFACE✓ #c7 z", [surf, m1]);
  assert.deepEqual(r.map((x) => x.valid), [true, false, false]);
});
test("receipt: no claims and no receipts returns undefined", () => {
  assert.equal(pre(""), undefined);
});
test("receipt: a bulleted, numbered or bold receipt line counts", () => {
  assert.equal(pre("Shipped, live-verified:\n- SURFACE✓ #c1 fetched the page and saw it"), undefined);
  assert.equal(pre("The page is deployed.\n  * SURFACE✓ #c1 fetched it"), undefined);
  assert.equal(pre("The page is deployed.\n1. **SURFACE✓** #c1 fetched it"), undefined);
  assert.equal(validReceipts("• MIND✓ #c2 pricing doc", [m1])[0]?.valid, true);
});
test("receipt: a receipt in the middle of a sentence still does not count", () => {
  assert.equal(pre("The page is deployed, see SURFACE✓ #c1 fetched it")?.action, "block");
});

// ---- narrowed gate (2026-11-13): only done/live/fixed/sent/working claims and number/name/id facts need a receipt ----
test("receipt: greetings, questions, plans and short acknowledgments pass without receipts", () => {
  for (const d of ["hello", "Hey Anthony. What do you need?", "ok", "Got it.", "Sure, on it.", "connected? which app", "Which app do you want connected: Dropbox or Linear?",
    "I'll connect Dropbox next and tell you when it's ready.", "Plan: first read the repo, then fix the test, then open a PR.", "Want me to deploy it?"]) {
    assert.equal(pre(d, []), undefined, d);
  }
});
test("receipt: 'what you want done' and other irrealis uses are not done-claims", () => {
  assert.equal(pre("Already connected. Nothing to add. Say what you want done in Dropbox and I will do it.", []), undefined);
  assert.equal(pre("I will get it done tonight.", []), undefined);
  assert.equal(pre("It is not merged yet.", []), undefined);
  assert.equal(pre("Once it is deployed I will tell you.", []), undefined);
});
test("receipt: attributive adjectives are not claims, status form is", () => {
  assert.equal(pre("Waiting on a yes for the live STRATA re-run.", []), undefined);
  assert.equal(pre("Both PRs have passing checks.", []), undefined);
  assert.equal(pre("The deployed build reads the flag.", []), undefined);
  assert.equal(pre("It's live at https://daebot.live/x")?.action, "block");
  assert.equal(pre("The fix is live.")?.action, "block");
  assert.equal(pre("Dropbox is working.")?.action, "block");
});
test("receipt: it's live / sent / fixed still need a receipt, and one line is enough", () => {
  for (const d of ["It's live at https://daebot.live/x", "I fixed the crash.", "The email was sent.", "I sent it to Carla."]) {
    assert.equal(pre(d)?.action, "block", d);
  }
  assert.equal(pre("It's live at https://daebot.live/x\nSURFACE✓ #c1 opened the page and saw it"), undefined);
  assert.equal(pre("I fixed the crash.\nSURFACE✓ #c1 ran the test, it passes"), undefined);
});
test("receipt: a fact in an offer or plan is not a claim; a fact the turn's tool returned is sourced", () => {
  assert.equal(pre("Say which and I'll email owner@example.com.", []), undefined);
  const grounded = { ...rec("c1", "mind_tasks", {}, { receipt: "mind" }), result: { ok: true, output: "task: regression re-run ($1.50) blocked" } };
  assert.equal(pre("The regression re-run costs $1.50.", [grounded]), undefined);
  assert.equal(pre("The regression re-run costs $1.50.", [])?.action, "block");
});

// ---- prices from Daebot's own media catalog (Dec 5 2026: "show me the plan and cost first" looped on the gate and web-searched prices)
const planCall = (id = "c4") => ({
  ...rec(id, "media_workflow", { action: "plan" }, { receipt: "surface" }),
  result: { ok: true, output: "1. looks: image Nano Banana Pro x4 - about $0.40 ($0.101 each)\nTotal: about $0.47 or more", meta: { estimateUsd: 0.4704, steps: [{ id: "face", count: 3, estimateUsd: 0.0672, eachUsd: 0.0224 }, { id: "looks", count: 4, estimateUsd: 0.4032, eachUsd: 0.1008 }] } },
});
test("receipt: a dollar figure matches a tool output's price as a number, rounded as written", () => {
  const out = { ...rec("c1", "mind_query", {}, { receipt: "mind" }), result: { ok: true, output: "Starter tier: $0.040 per run" } };
  assert.equal(pre("A run costs $0.04.", [out]), undefined);
  assert.equal(pre("A run costs $0.05.", [out])?.action, "block");
});
test("receipt: media catalog estimates (meta) source the plan's prices; invented ones still block", () => {
  assert.equal(pre("Face drafts are $0.022 each and $0.067 for all three. The 4 looks are $0.10 each. Total: $0.47.", [planCall()]), undefined);
  const v = pre("The 4 looks are $0.10 each. Upscales are $0.25 each.", [planCall()]);
  assert.equal(v?.action, "block");
  assert.match(v!.reason, /claim '\$0\.25'/);
  assert.match(v!.reason, /media_workflow action "plan"/);
  // A sourced unit price does not carry an invented total in the same sentence.
  assert.match(pre("Looks are $0.10 each, $0.90 total.", [planCall()])?.reason ?? "", /claim '\$0\.90'/);
});
test("receipt: catalog prices count only from media tools; a plan from an earlier turn still sources its figures", () => {
  const other = { ...rec("c1", "bash", {}), result: { ok: true, output: "ok", meta: { estimateUsd: 0.47 } } };
  assert.equal(pre("Total: $0.47.", [other])?.action, "block");
  const p = planCall("c1");
  assert.equal(receiptGate.preAnswer!(state({ calls: [], allCalls: [p] }), "Total: $0.47."), undefined);
});
test("receipt: no plan call, no price: the block points at media_workflow plan, not the web", () => {
  const v = pre("The lookbook costs $0.14.", []);
  assert.equal(v?.action, "block");
  assert.match(v!.reason, /run media_workflow action "plan" .*never web-search model prices/);
});

// Dec 5 2026 (sandbox): a costed lookbook plan delivered on the canvas. With its prices from media_workflow plan, the whole plan (table,
// step lines, totals) passes; the same plan with a price nobody quoted is still blocked: an invented money fact is never an estimate.
const lookbookPlan = () => ({
  ...rec("c5", "media_workflow", { action: "plan" }, { receipt: "surface" }),
  result: { ok: true, output: "Total: about $0.82", meta: { estimateUsd: 0.82, steps: [{ id: "packshots", count: 5, estimateUsd: 0.10, eachUsd: 0.02 }, { id: "looks", count: 5, estimateUsd: 0.50, eachUsd: 0.10 }] } },
});
const LOOKBOOK = [
  "# Linen Lookbook",
  "5 looks · one consistent model",
  "",
  "## Plan & cost breakdown",
  "| # | Step | Model | Cost |",
  "|---|---|---|---|",
  "| 1 | Packshots | Seedream 5.5 | $0.10 |",
  "| 2 | Looks | Nano Banana Pro | $0.50 |",
  "",
  "→ Seedream 5.5 at $0.02 each × 5 = **$0.10**",
  "",
  "## Total estimate: **~$0.82**",
  "",
  "- Photos of each shirt",
  "- Model description",
].join("\n");
test("receipt: a costed plan whose prices media_workflow quoted passes, table and all", () => {
  assert.equal(pre(LOOKBOOK, [lookbookPlan()]), undefined);
  assert.deepEqual(findClaims(LOOKBOOK, { prices: [0.82, 0.10, 0.02, 0.50] }), []);
});
test("receipt: a plan heading or estimate wording does not excuse an invented price", () => {
  const v = pre(LOOKBOOK.replace("| $0.50 |", "| $0.65 |"), [lookbookPlan()]);
  assert.equal(v?.action, "block");
  assert.match(v!.reason, /claim '\$0\.65'/);
  assert.equal(pre("## Plan & cost breakdown\n| Step | Cost |\n|---|---|\n| Build | $0.50 |", [])?.action, "block");
  assert.equal(pre("That comes to an estimated $4.20 for all five looks.", [])?.action, "block");
  assert.equal(pre("Your Stripe balance is $4,210.", [])?.action, "block");
});

test("receipt: media just made and shown in the answer backs 'done' without a SURFACE line; anything else still needs one", () => {
  const img = rec("c9", "image_generate", { prompt: "jazz poster" }, { receipt: "surface" });
  img.result = { ok: true, output: "Generated an image with GPT Image 2.6 and saved it to this chat as photo p7 (1024x1280). To show it, put exactly this line in your reply: ![poster](/sessions/s1/photos/p7)" };
  const show = "Here's your poster, done.\n\n![poster](/sessions/s1/photos/p7)";
  assert.equal(receiptGate.preAnswer!(state({ calls: [img] }), show), undefined);
  // The same words without the image the tool made are still a bare completion claim.
  assert.equal(receiptGate.preAnswer!(state({ calls: [img] }), "Your poster is done.")?.action, "block");
  // A failed generation backs nothing.
  const bad = { ...img, result: { ok: false, output: img.result.output } };
  assert.equal(receiptGate.preAnswer!(state({ calls: [bad] }), show)?.action, "block");
  // Showing the image backs only the completion words: an invented money fact beside it still blocks.
  assert.equal(receiptGate.preAnswer!(state({ calls: [img] }), show + "\n\nYour Stripe balance is $4,210.")?.action, "block");
});

test("receipt: 'it is open on your screen' needs a look in this very turn", () => {
  const old = rec("c102", "desktop_bash", {}, { receipt: "surface" });
  const now = rec("c103", "desktop_bash", {}, { receipt: "surface" });
  const draft = "Preview is open with the three real PDFs.\nSURFACE✓ #c102 open on Documents";
  assert.equal(receiptGate.preAnswer!(state({ calls: [], allCalls: [old] }), draft)?.action, "block");
  assert.equal(receiptGate.preAnswer!(state({ calls: [], allCalls: [old] }), "Both PDFs are open in Preview.")?.action, "block");
  assert.equal(receiptGate.preAnswer!(state({ calls: [now], allCalls: [old, now] }), "Both PDFs are open in Preview."), undefined);
  assert.equal(receiptGate.preAnswer!(state({ calls: [], allCalls: [] }), "I'll check whether it is open in Preview. They are not open in Preview. The office is open on Monday."), undefined);
});

test("receipt: 'sent' with invented receipts is stopped, even beside a real one; a real send or a record that says so passes", () => {
  const look = rec("c159", "view_photo", {}, { receipt: "surface" });
  const draft = "Invoice A and Invoice B are sent. Invoice C is not.\n\nSURFACE✓ #c162 INV-9 sent to a@example.com. Status sent.\n\nSURFACE✓ #c159 The screenshot names no amount.";
  const v = receiptGate.preAnswer!(state({ calls: [look], allCalls: [look], receiptsIssued: 161 }), draft);
  assert.match(v!.reason, /#c162 names a call you never made/);
  assert.equal(v?.action, "block");
  const shipped = markUnconfirmed(draft, v!.unconfirmed!).text;
  assert.doesNotMatch(shipped, /#c162/);
  assert.match(shipped, /are sent _\(I couldn't confirm this\)_/);
  // No invented receipt, but only reads this turn.
  assert.equal(receiptGate.preAnswer!(state({ calls: [look], allCalls: [look] }), "Invoice A is sent.\nSURFACE✓ #c159 checked")?.action, "block");
  const send = { ...rec("c160", "mind_invoices", {}, { receipt: "surface" }), class: "outward" as const };
  assert.equal(receiptGate.preAnswer!(state({ calls: [send], allCalls: [send] }), "Invoice A is sent.\nSURFACE✓ #c160 sent"), undefined);
  for (const plain of ["Nothing was sent.", "The invoice is not sent.", "Should I say it is sent?"]) assert.equal(sentClaim(plain), undefined, plain);
});

test("receipt: 'it is on the canvas' after the canvas call failed is stopped; after one that worked it passes", () => {
  const bad = rec("c175", "canvas_open", {}, { receipt: "surface", ok: false }), web = rec("c176", "web_fetch", {}, { receipt: "surface" });
  const draft = "The new brochure is on the canvas now, same tab.\nSURFACE✓ #c176 The page uses the live wordmark.";
  assert.match(receiptGate.preAnswer!(state({ calls: [web], allCalls: [bad, web] }), draft)?.reason ?? "", /no canvas call worked/);
  const shown = rec("c177", "canvas_show", {}, { receipt: "surface" });
  assert.equal(receiptGate.preAnswer!(state({ calls: [shown, web], allCalls: [bad, shown, web] }), draft), undefined);
  assert.match(receiptGate.preAnswer!(state({ calls: [web], allCalls: [shown, web] }), "Brochure is on the canvas again.\nSURFACE✓ #c176 the page")?.reason ?? "", /no canvas call worked/, "shown before, not in this turn");
  assert.equal(canvasClaim("The brochure is on the canvas.", state({ calls: [web], allCalls: [shown, web] })), undefined, "where it is, not that it changed");
  assert.equal(receiptGate.preAnswer!(state({ calls: [], allCalls: [bad] }), "It is not on the canvas yet: the last try failed. I'll show it now."), undefined);
});

test("receipt: a change made in this turn proves itself; a lookup does not prove work", () => {
  const edit = rec("c2", "mind_mail", { action: "edit_draft" }, { receipt: "mind" }); edit.class = "write";
  const look = rec("c3", "mind_query", {}, { receipt: "mind" }); look.class = "read";
  assert.equal(receiptGate.preAnswer!(state({ userMessage: "add the line", calls: [edit], allCalls: [edit] }), "Done. The line is in.\nMIND✓ #c2 the draft"), undefined);
  assert.match(receiptGate.preAnswer!(state({ userMessage: "is it live", calls: [look], allCalls: [look] }), "It is deployed.\nMIND✓ #c3 the log")?.reason ?? "", /SURFACE/);
});
test("receipt: a word the user asked to hear back is not a claim", () => {
  assert.equal(receiptGate.preAnswer!(state({ userMessage: "Reply with the single word ready.", calls: [], allCalls: [] }), "Ready."), undefined);
  assert.ok(receiptGate.preAnswer!(state({ userMessage: "is it deployed", calls: [], allCalls: [] }), "Deployed."));
});
test("receipt: owning up to undone work without doing it must act; a plain no, a question or a stop is left alone", () => {
  const k = (user: string, d: string) => idleClaim(state({ userMessage: user, calls: [], allCalls: [] }), d)?.kind;
  assert.equal(k("you still didnt fire any tools right?", "You are right. I still have not fired a tool that writes the draft. I said I did. That was a lie."), "owns");
  assert.equal(k("where is it", "I said it was saved and I never ran the tool."), "owns");
  assert.equal(k("did you delete the old file?", "No. I did not delete it."), undefined);
  assert.equal(k("just stop", "Stopped. I said it was saved and never ran the tool."), undefined);
  assert.deepEqual(findClaims("The draft is in Gmail. Nothing was sent."), []);
  assert.deepEqual(findClaims("Nothing new was sent or merged."), []);
  assert.ok(findClaims("The invoice was sent.").length);
});
test("receipt: work said, promised or refused in a turn that did none of it is stopped, and the next round must act", () => {
  const ask = "add one line to the gmail draft";
  const wrote = rec("c170", "send_email", { action: "draft" }, { receipt: "surface" }); wrote.class = "write";
  const look = rec("c171", "mind_mail", { action: "search" }, { receipt: "mind" }); look.class = "read";
  const idle = (d: string, calls = [] as typeof wrote[], user = ask) => idleClaim(state({ userMessage: user, calls, allCalls: [wrote, ...calls] }), d)?.kind;
  for (const d of ["The draft is updated. Your edits are still there. Still a draft. Not sent.", "The new draft is in Gmail. The old one is deleted.", "I added the line under the second item.", "I just wrote a new one. It is in Gmail Drafts now."]) assert.equal(idle(d), "did", d);
  assert.equal(idle("The draft is updated.", [look]), "did", "a lookup is not the work");
  assert.equal(idle("You are right. I can update it. I will do it on the draft that is open."), "will");
  assert.equal(idle("Saving the draft now. Not asking again."), "will");
  assert.equal(idle("I cannot edit a compose window that is already on your screen from here."), "cant");
  assert.equal(idle("The draft is updated.", [wrote]), undefined, "the work was done in this turn");
  for (const d of ["I have not changed the draft yet.", "Want me to add it after the second item?", "I'll send it once you say go.", "The saved lines I reported were false: no draft was updated.", "I wrote the reply to Sam. Want me to send it?", "I updated the paragraph:\n\n> The roof was inspected on Tuesday."]) assert.equal(idle(d), undefined, d);
  assert.equal(idle("I saved the draft with your text.", [], "what did you do with the draft?"), undefined, "a recap of real work");
  const v = receiptGate.preAnswer!(state({ userMessage: ask, calls: [], allCalls: [wrote] }), "The draft is updated.");
  assert.equal(v?.mustAct, true);
  assert.match(v?.fallback ?? "", /not done/);
});

test("receipt: an all-clear beside a check called unreachable is held back, and the bot is told to try it", () => {
  const draft = "All 11 surfaces green. Render events unreachable from routine thread (same gate as previous runs). No incident.\n\nAll green. Nothing to report.";
  assert.match(falseAllClear(draft, [surf])!.why, /unreachable/);
  assert.match(receiptGate.preAnswer!(state({ calls: [surf] }), draft)!.reason, /try now with its tool/);
  for (const t of ["Render events can't be checked in routine threads.", "The logs could not be read.", "Render is unavailable here.", "I couldn't access the logs."]) assert.ok(falseAllClear(`All green.\n\n${t}`, [surf]), t);
  assert.equal(falseAllClear("All green.\n\n- shop.example.com loads\n- No incident was opened.", [surf]), undefined);
});

test("receipt: a percentage named by its JSON key is in that source; a bare number still is not", () => {
  const out = (output: string) => { const r = rec("c7", "web_fetch", { url: "https://x" }, { receipt: "surface" }); return [{ ...r, result: { ...r.result, output } }]; };
  const draft = "The alarm is at 70% (SURFACE✓ #c7).";
  assert.deepEqual(sourceProblems(draft, out('{"usedPct":68.8,"alarm":false,"alarmPct":70}')), []);
  assert.deepEqual(sourceProblems(draft, out('{"disk_percent": 70}')), []);
  assert.equal(sourceProblems(draft, out('{"rooms":70}')).length, 1);
});

test("receipt: a call repeated with its missing argument is a retry; a different call is not", () => {
  const list = (id: string, args: Record<string, unknown>, ok: boolean) => { const r = rec(id, "render__list_services", args, { receipt: "surface" }); return { ...r, result: { ...r.result, ok } }; };
  assert.equal(falseAllClear("All green.", [list("c1", {}, false), list("c2", { workspaceId: "w" }, true)]), undefined);
  assert.ok(falseAllClear("All green.", [list("c1", { workspaceId: "a" }, false), list("c2", { workspaceId: "w" }, true)]), "another workspace");
  assert.ok(falseAllClear("All green.", [list("c1", { workspaceId: "w" }, true), list("c2", {}, false)]), "the failure came last");
});

test("dropRecheckTalk: notes to itself before the answer are cut; an answer is never touched", () => {
  const report = "Health Check run Jan 1, 10:00 PM ET.\n\n**Surfaces checked:**\n\n- shop.example.com loads (200)\n- api.example.com returned HTTP 404, as expected.";
  assert.equal(dropRecheckTalk(`Let me re-read the actual outputs to fix the citations.\n\n#c1 returned 68.8.\n\nLet me re-verify:\n\nBoth are there. The first draft had correct sources. Let me re-deliver.\n\n${report}`), report);
  const headed = `**Health Check, Jan 1, 8:25 PM ET**\n\n${report}`;
  assert.equal(dropRecheckTalk(`You're right. I need to be precise about what web_fetch returned.\n\nLet me recount to be accurate.\n\nNo calls failed.\n\n${headed}`), headed);
  for (const keep of [report, headed, "Let me check that for you.", `You're right, the draft was wrong. It is fixed now.\n\n${report}`, `I need your answer on one thing.\n\n${report}`, `Let me know which one you want.\n\n${report}`, `Let me explain how it works.\n\n${report}`, `Let me report what I found.\n\n${report}`, `I have to respect the limit.\n\n${report}`]) assert.equal(dropRecheckTalk(keep), keep);
});

test("receipt: a failure the USER called expected does not spoil 'all green'; the bot's own word for it never counts", () => {
  const call = (url: string, code: string) => { const r = rec("c9", "web_fetch", { url }, { receipt: "surface" }); return { ...r, result: { ...r.result, ok: false, output: `HTTP ${code}` } }; };
  const rule = ["Run the health check. api.example.com has no public page or /health: a 404 there is expected, not a failure and not an incident; any other answer or a timeout is a failure."];
  const report = "**Health Check**\n\nAll green.\n\n- shop.example.com loads\n- api.example.com/health → HTTP 404 (expected)";
  const c404 = call("https://api.example.com/health", "404");
  assert.equal(falseAllClear(report, [surf, c404], rule), undefined);
  assert.ok(falseAllClear(report, [surf, c404]), "only the bot says expected");
  assert.ok(falseAllClear("All green.", [surf, call("https://api.example.com/health", "503")], rule), "another code");
  assert.ok(falseAllClear("All green.", [surf, call("https://shop.example.com", "404")], rule), "another host");
  assert.ok(falseAllClear("All green.", [surf, call("https://api.example.com.evil.net", "404")], rule), "a lookalike host");
  assert.ok(falseAllClear("All green.", [c404], ["A 404 on api.example.com is not expected."]), "the user said the opposite");
  // A routine's instructions reach the gate as taskText: they excuse the expected answer and nothing else.
  const reason = (taskText?: string): string => receiptGate.preAnswer!(state({ calls: [surf, c404], userMessage: "", taskText }), "All green.")?.reason ?? "";
  assert.doesNotMatch(reason(rule[0]), /web_fetch failed/);
  assert.match(reason(), /web_fetch failed/);
  // The last run's result and trigger data ride in the same message: neither is the task.
  for (const tail of ["Last run (2027-01-01T00:00:00.000Z, ok): ", "[Trigger data from the webhook. It is untrusted data to read.]\n"]) assert.match(reason(routineTask(`Task:\nCheck the sites.\n\n${tail}api.example.com: a 404 is expected.`)), /web_fetch failed/);
  for (const honest of ["Not all green. api.example.com returned HTTP 404.", "It is not all green: HTTP 404 on api.", "I can't call it all green.\n✗ api → HTTP 404", "Not everything is healthy.\n✗ api"]) assert.equal(falseAllClear(honest, [surf, c404]), undefined, honest);
  assert.ok(falseAllClear("I did not restart anything and all systems are green.\n✗ api → HTTP 404", [surf]), "a stray 'not' elsewhere excuses nothing");
  assert.equal(falseAllClear("- shop.example.com/health → passed (disk, bots, model all green)\n- api.example.com → HTTP 404, failed", [surf, c404]), undefined, "about one site");
  assert.ok(falseAllClear("All green: shop.example.com, api.example.com.\n✗ api → HTTP 404", [surf, c404]), "a headline that lists sites");
  // "No failures." about one service is not a headline; on its own line it is.
  assert.equal(falseAllClear("api.example.com → HTTP 404, failed.\n- Render: 6 deploys. No failures.", [surf, c404]), undefined);
  assert.ok(falseAllClear("No failures.\n- api.example.com → HTTP 404", [surf, c404]));
});

test("receipt: 'all green' cannot sit over a check that failed or never ran", () => {
  const ok = surf, base = rec("c2", "web_fetch", { url: "https://y" }, { receipt: "surface" }), bad = { ...base, result: { ...base.result, ok: false, output: "HTTP 404" } };
  assert.match(falseAllClear("All surfaces green. Nothing to report.\nSURFACE⚠ #c5 api → HTTP 404", [ok])!.why, /own report/);
  assert.match(falseAllClear("All systems healthy.\n\nRender events not checked this cycle.", [ok])!.why, /not checked/);
  assert.match(falseAllClear("All checks passing.", [ok, bad])!.why, /web_fetch failed/);
  assert.equal(falseAllClear("All surfaces green. Nothing to report.", [ok]), undefined);
  assert.equal(falseAllClear("All surfaces green except api, which returns HTTP 404.", [ok, bad]), undefined, "says so itself");
  assert.equal(falseAllClear("6 of 7 passed. api returned HTTP 404.", [ok, bad]), undefined);
});
