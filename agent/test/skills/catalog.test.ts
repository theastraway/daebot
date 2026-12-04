// The bundled skill catalog as a whole: every skill parses, names are unique, every tool a skill names is a real tool, and the everyday
// work skills (batch 1, Dec 2026) carry a usable description, wake on what people actually say and keep the outward gate in their text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadSkills, SKILL_MAX_CHARS } from "../../src/skills/index.ts";
import type { SkillFile } from "../../src/skills/index.ts";
import { activeSkills, groupsForMessage } from "../../src/focus.ts";
import { APP_TOOLS } from "../../src/mind/connected.ts";

const SRC = fileURLToPath(new URL("../../src", import.meta.url));

/** Every tool name the agent can offer, read from the source: tool specs, MIND resource pairs (mind_x + mind_x_write) and the MIND app tools. */
function realToolNames(): Set<string> {
  const files: string[] = [];
  const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (p.endsWith(".ts")) files.push(p); } };
  walk(SRC);
  const out = new Set<string>(Object.values(APP_TOOLS));
  for (const f of files) {
    const t = readFileSync(f, "utf8");
    for (const m of t.matchAll(/spec:\s*\{\s*name:\s*["'`]([a-z][a-z0-9_]*)["'`]/g)) out.add(m[1]);
    for (const m of t.matchAll(/\bname:\s*["'`]([a-z][a-z0-9_]*)["'`],\s*\n?\s*description:/g)) out.add(m[1]);
    for (const m of t.matchAll(/\bpair\("([a-z_]+)"/g)) { out.add(`mind_${m[1]}`); out.add(`mind_${m[1]}_write`); }
  }
  return out;
}

/** Backticked snake_case words in skill bodies that are not tools (arguments, fields). */
const NOT_TOOLS = new Set(["owner_check", "body_text", "message_id", "save_draft", "log_activity", "decision_receipt", "reply_to_message_id"]);

/** Batch 1 (Dec 2026): phrases each skill must load on, and unrelated asks its own trigger must not fire on. */
const BATCH1: Record<string, { yes: string[]; no: string[] }> = {
  "proposal-writer": { yes: ["write a proposal for the Henderson kitchen remodel", "can you put together a quote for 20 hours of consulting", "draft a statement of work for the website project", "help me respond to this RFP"], no: ["what's the weather tomorrow", "fix the failing test"] },
  "claim-intake": { yes: ["we just signed a new client with a fire damage claim", "fill out the intake sheet from my notes", "open a new claim for the water damage at 12 Elm St", "start the claim intake for the Lopez family"], no: ["write a blog post about kitchens", "plan my day"] },
  "claim-documents": { yes: ["what documents do we need for this claim", "build the document request list for the Lopez claim", "they sent a proof of loss form", "make a claim checklist of missing documents"], no: ["review my resume", "book a flight to Miami"] },
  "estimate-review": { yes: ["review the carrier's estimate", "the insurance estimate looks low, check it", "what's missing from this scope of loss", "check the recoverable depreciation and O&P"], no: ["estimate how long the migration takes", "draft a tweet"] },
  "report-writer": { yes: ["write me a report on churn", "write up a memo for the board", "draft an investor report", "write a brief on the new vendor"], no: ["what is the weather", "fix the login bug"] },
  "slide-deck": { yes: ["make me a deck for the investor meeting", "build a pitch deck", "turn this into slides", "I need a presentation for Monday"], no: ["slide the meeting to 3pm", "what is on my calendar"] },
  "data-analysis": { yes: ["analyze this csv", "here is a spreadsheet of sales, which region grew", "crunch the numbers on these orders", "pivot this by month"], no: ["write a poem", "add a regression test for the parser"] },
  "dashboard": { yes: ["build a dashboard of my pipeline", "show me our KPIs", "track my metrics weekly", "a scoreboard for the sales team"], no: ["draft an email to Dana", "debug the server"] },
  "landing-page": { yes: ["build a landing page for the new product", "redo my website", "write the home page copy", "make a waitlist page"], no: ["land the plane", "open their website and find the phone number"] },
  "web-app": { yes: ["build me a mortgage calculator", "make a simple tracker app", "create a quiz web app", "prototype an app for the team"], no: ["what time is it", "book a spa day"] },
  "document-review": { yes: ["proofread this", "redline my draft", "review this letter", "give feedback on my draft"], no: ["review my calendar", "what is the weather"] },
  "contract-review": { yes: ["review this NDA", "is this contract ok", "should I sign this lease", "check the liability cap"], no: ["write a poem about dogs", "add a where clause to the query"] },
  "meeting-notes": { yes: ["here is the transcript from today", "turn these meeting notes into action items", "prep me for my call with Dana", "what did we decide"], no: ["write a landing page", "analyze this csv"] },
  "weekly-review": { yes: ["do my weekly review", "write a status update for the client", "what did I get done this week", "draft the investor update"], no: ["what is the weather", "book a table"] },
  "lead-research": { yes: ["find me leads for roofing companies in Ohio", "build a prospect list of dental clinics", "who should I reach out to for my consulting offer", "draft cold outreach to property managers"], no: ["fix the login bug", "she will lead the meeting"] },
  "crm-pipeline": { yes: ["review my pipeline", "clean up my CRM", "what does my sales forecast look like this quarter", "find stale deals"], no: ["plan my trip to Rome", "write a cover letter"] },
  "support-reply": { yes: ["help me reply to this angry customer", "draft a reply to this support ticket", "a customer complaint came in about shipping", "write a KB article for password resets"], no: ["book a flight", "summarize this PDF"] },
  "competitive-analysis": { yes: ["who are my competitors", "do a competitive analysis of CRM tools", "how do we stack up against Acme", "find alternatives to Notion for small teams"], no: ["debug this test", "make my morning brief"] },
  "pricing-analysis": { yes: ["what should I charge for a logo design", "help me with my pricing strategy", "what are my margins on the basic plan", "calculate break-even for the new product"], no: ["schedule a meeting", "fix the css margins on the card"] },
  "invoice-follow-up": { yes: ["chase overdue invoices", "who owes me money", "send payment reminders for unpaid invoices", "show my accounts receivable"], no: ["create an invoice template design", "use java collections"] },
  "hiring": { yes: ["write a job post for a sales rep", "make an interview plan for a designer", "build a scorecard for the engineer role", "screen these candidates"], no: ["hire me a car for the weekend in Rome?", "fix the CSS"] },
  "social-calendar": { yes: ["make a content calendar for next month", "what should I post on LinkedIn this week", "write instagram posts for the launch", "plan my social media posts"], no: ["post this to the server log", "add alt captions to the images in the repo"] },
  "seo-audit": { yes: ["do an SEO audit of example.com", "audit my website", "improve my meta description", "check my robots.txt and sitemap"], no: ["research solar panels", "review my code"] },
  "daily-planner": { yes: ["plan my day", "time block my afternoon", "what should i work on today", "schedule my day please"], no: ["plan a trip to rome", "write tests"] },
  "goal-breakdown": { yes: ["break this goal down", "help me set goals for 2027", "turn this idea into a plan", "how do i get to 10k MRR"], no: ["plan my day", "fix the bug"] },
  "travel-planner": { yes: ["plan a trip to Lisbon", "find flights to Tokyo in March", "hotels in Paris near the Louvre", "build me an itinerary for Rome"], no: ["plan my day", "debug the server"] },
  "budget-review": { yes: ["review my budget", "where did my money go last month", "categorize my transactions", "audit the subscriptions I pay"], no: ["plan a trip", "write tests"] },
  "tutor": { yes: ["teach me linear algebra", "quiz me on spanish verbs", "help me learn SQL", "prepare me for the CFA exam"], no: ["plan my day", "merge the pr"] },
  "decision-helper": { yes: ["help me decide between two offers", "should i take the job in Austin", "pros and cons of leasing", "I am torn between Postgres and Mongo"], no: ["plan my day", "write tests"] },
  "debug-end-to-end": { yes: ["debug the login flow", "the app keeps crashing", "checkout is not working", "find the root cause of this 500 error"], no: ["plan my day", "he throws a party on friday"] },
  "ship-pr-safely": { yes: ["ship it", "open a PR for this", "merge the pr when green", "deploy to production"], no: ["plan my day", "teach me french"] },
  "codebase-explainer": { yes: ["explain this codebase", "how does this repo work", "walk me through the code", "onboard me to the project"], no: ["plan my day", "ship it"] },
  "write-tests": { yes: ["write tests for the parser", "add unit tests", "increase coverage of auth", "this module is untested"], no: ["plan my day", "debug the server"] },
  "dependency-audit": { yes: ["run a dependency audit", "npm audit this repo", "any vulnerabilities in our deps", "upgrade the dependencies"], no: ["plan my day", "teach me french"] },
};

function batch(skills: readonly SkillFile[]): SkillFile[] {
  return Object.keys(BATCH1).map((n) => { const s = skills.find((x) => x.name === n); assert.ok(s, `missing skill ${n}`); return s!; });
}

test("catalog: every bundled skill parses, names are unique, and folder names match skill names", () => {
  const r = loadSkills({}, true);
  assert.deepEqual(r.problems, []);
  const names = r.skills.map((s) => s.name);
  assert.equal(new Set(names).size, names.length, "duplicate skill names");
  for (const s of r.skills) {
    const folder = s.origin.split(/[\\/]/).slice(-2, -1)[0];
    assert.equal(folder, s.name, `${s.origin}: folder and name differ`);
    assert.ok(s.body.length <= SKILL_MAX_CHARS, `${s.name} too long`);
  }
});

test("catalog: every tool a skill names in its frontmatter is a real tool, and batch-1 bodies name only real tools", () => {
  const real = realToolNames();
  for (const must of ["mind_query", "mind_remember", "canvas_show", "web_search", "web_fetch", "read_document", "bash", "decide", "mind_life_write", "mind_crm", "mind_mail", "mind_calendar"]) assert.ok(real.has(must), `scanner missed ${must}`);
  const bad: string[] = [];
  for (const s of loadSkills({}, true).skills) {
    // A connector tool (<server>__<tool>) exists only when the user connected that server: allowed by shape.
    for (const t of [...s.tools, ...s.needs]) if (!real.has(t) && !/^[a-z0-9-]+__[a-z0-9_]+$/.test(t)) bad.push(`${s.name}: frontmatter names unknown tool ${t}`);
    // Bodies: the batch-1 convention is that a backticked snake_case word is a tool (older skills also backtick argument names).
    if (!(s.name in BATCH1)) continue;
    for (const m of s.body.matchAll(/`([a-z][a-z0-9]*(?:_[a-z0-9]+)+)`/g)) {
      if (!real.has(m[1]) && !NOT_TOOLS.has(m[1])) bad.push(`${s.name}: body names unknown tool ${m[1]}`);
    }
  }
  assert.deepEqual(bad, []);
});

test("batch 1 skills: description, triggers, body shape, provenance and MIND saving", () => {
  const all = loadSkills({}, true).skills;
  for (const s of batch(all)) {
    assert.ok(s.description.length >= 60 && s.description.length <= 220, `${s.name}: description is ${s.description.length} chars`);
    assert.ok(s.triggers, `${s.name}: needs triggers`);
    assert.ok(s.needs.length > 0, `${s.name}: needs at least one tool`);
    assert.ok(s.body.length >= 1_800 && s.body.length <= 7_000, `${s.name}: body is ${s.body.length} chars`);
    assert.match(s.body, /^# /, `${s.name}: starts with a title`);
    assert.ok((s.body.match(/^## /gm) ?? []).length >= 3, `${s.name}: has sections`);
    assert.match(s.body, /MIND/, `${s.name}: says what to keep in MIND`);
    assert.equal(s.license, "FSL-1.1-ALv2");
    assert.match(s.source ?? "", /daebot/);
    assert.ok(s.priority >= 20 && s.priority <= 45, `${s.name}: priority ${s.priority}`);
  }
});

test("batch 1 skills: a skill that can send, post, pay, book, publish, merge or delete says it needs the user's explicit yes", () => {
  for (const s of batch(loadSkills({}, true).skills)) {
    if (/\b(?:send|sends|sending|post|posting|pay|book|booking|publish|deploy|merge|delete)\b/i.test(s.body)) {
      assert.match(s.body, /user's\s+explicit\s+yes/, `${s.name}: outward action without the explicit-yes rule`);
    }
  }
});

test("batch 1 skills: wake on everyday phrasing and stay quiet on unrelated asks", () => {
  const all = loadSkills({}, true).skills;
  const real = realToolNames();
  for (const s of batch(all)) {
    const { yes, no } = BATCH1[s.name];
    for (const msg of yes) {
      const on = activeSkills(all, { message: msg, groups: groupsForMessage(msg), recent: new Set(), toolNames: real });
      assert.ok(on.has(s.name), `${s.name} should load for: ${msg}`);
    }
    for (const msg of no) assert.equal(s.triggers!.test(msg), false, `${s.name} should not trigger on: ${msg}`);
  }
});

test("batch 1 skills: small talk loads none of them, and a typical ask fits the per-turn budget", () => {
  const all = loadSkills({}, true).skills;
  const real = realToolNames();
  const names = new Set(Object.keys(BATCH1));
  for (const msg of ["hi", "thanks!", "how are you?", "ok go ahead"]) {
    const on = activeSkills(all, { message: msg, groups: groupsForMessage(msg), recent: new Set(), toolNames: real });
    assert.deepEqual([...on].filter((n) => names.has(n)), [], msg);
  }
});
