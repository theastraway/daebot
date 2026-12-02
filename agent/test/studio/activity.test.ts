import { test } from "node:test";
import assert from "node:assert/strict";
import { actionLine, shellLine, shortUrl, contextLeftPct, ActivityBook, withActivity, ACTIVITY_TTL_MS, MAX_LINE } from "../../src/studio/activity.ts";
import { studioReasonFor, STUDIO_REASONS } from "../../src/gateway/studio-bus.ts";

test("a tool call reads as plain words; files show only their name", () => {
  assert.equal(actionLine("read_file", { path: "/Users/x/app/src/pricing.tsx" }), "Reading pricing.tsx");
  assert.equal(actionLine("edit_file", { path: "web/style.css" }), "Editing style.css");
  assert.equal(actionLine("write_file", {}), "Writing a file");
  assert.equal(actionLine("grep", { pattern: "password=" }), "Searching the code", "a search pattern is never shown");
  assert.equal(actionLine("web_search", { query: "best CRM for agencies" }), 'Searching the web for "best CRM for agencies"');
  assert.equal(actionLine("mind_query", { query: "x" }), "Checking MIND");
  assert.equal(actionLine("mind_remember", {}), "Saving to MIND");
  assert.equal(actionLine("bot_talk", { to: "scout" }), "Talking to a teammate bot");
  assert.equal(actionLine("mcp__claude_ai_Gmail__search_threads", {}), "Using search threads");
  assert.equal(actionLine("", {}), "Working");
  assert.ok(actionLine("some_tool_with_a_really_long_name_that_goes_on_and_on_forever", {}).length <= MAX_LINE);
  assert.equal(actionLine("read_file", { path: "a\nb\u0000c.txt" }), "Reading a b c.txt", "control characters never reach the bubble");
});

test("a shell command says what it is for and never the command (it can carry secrets)", () => {
  assert.equal(shellLine("npm test"), "Running tests");
  assert.equal(shellLine("cd agent && node --test test/x.test.ts"), "Running tests");
  assert.equal(shellLine("npx tsc --noEmit -p ."), "Checking the code");
  assert.equal(shellLine("git push origin main"), "Syncing code");
  assert.equal(shellLine("npm install left-pad"), "Installing packages");
  assert.equal(shellLine("npm run build"), "Building");
  assert.equal(shellLine("curl -H 'Authorization: Bearer sk-123' https://x"), "Running a command");
  assert.equal(actionLine("bash", { command: "export KEY=sk-live-abc && ./deploy.sh" }), "Shipping a release");
  assert.ok(!actionLine("bash", { command: "echo sk-live-abc" }).includes("sk-live"));
});

test("a URL loses its scheme, query, fragment, credentials and long ids", () => {
  assert.equal(shortUrl("https://www.acme.com/pricing?utm=x&token=abc#top"), "acme.com/pricing");
  assert.equal(shortUrl("https://user:pw@acme.com/"), "acme.com");
  assert.equal(shortUrl("https://g2.com/products/acme/reviews"), "g2.com/acme/reviews");
  assert.equal(shortUrl("https://x.io/share/9f8e7d6c5b4a39281706f5e4/view"), "x.io/share/view");
  assert.equal(shortUrl("file:///etc/passwd"), "");
  assert.equal(shortUrl("not a url"), "");
  assert.equal(actionLine("web_fetch", { url: "https://acme.com/pricing?key=SECRET" }), "Reading acme.com/pricing");
  assert.equal(actionLine("web_fetch", { url: "javascript:alert(1)" }), "Reading a web page");
});

test("context left comes only from real token counts", () => {
  assert.equal(contextLeftPct(32_000, 128_000), 75);
  assert.equal(contextLeftPct(200_000, 128_000), 0);
  assert.equal(contextLeftPct(0, 128_000), undefined, "no count, no bar");
  assert.equal(contextLeftPct(undefined, 128_000), undefined);
  assert.equal(contextLeftPct(10, 0), undefined);
});

test("the book: one line per running session, newest per bot, need beats work, usage inside a tool is ignored, done and staleness clear it", () => {
  const book = new ActivityBook(100_000);
  const ann = { owner: "ann", bot: "b-forge" };
  assert.equal(book.note("s1", ann, { type: "usage", usage: { promptTokens: 40_000 } }, 1000), true, "a new session shows Thinking");
  assert.equal(book.note("s1", ann, { type: "toolStart", tool: "bash", args: { command: "npm test" } }, 1100), true);
  assert.equal(book.note("s1", ann, { type: "usage", usage: { promptTokens: 99_000 } }, 1150), false, "an image model inside a tool is not this context");
  let a = book.forOwner("ann", 1200)["b-forge"];
  assert.deepEqual([a.doing, a.kind, a.contextLeft, a.contextUsed], ["Running tests", "work", 60, 40_000]);
  book.note("s1", ann, { type: "toolEnd", tool: "bash" }, 1300);
  assert.equal(book.note("s1", ann, { type: "text" }, 1400), true);
  assert.equal(book.forOwner("ann", 1400)["b-forge"].doing, "Writing the answer");
  assert.equal(book.note("s1", ann, { type: "text" }, 1450), false, "text deltas do not nudge the page again");
  // A second session of the same bot that is waiting on the user wins over the newer work line.
  book.note("s2", ann, { type: "permission" }, 1500);
  book.note("s1", ann, { type: "toolStart", tool: "read_file", args: { path: "a.ts" } }, 1600);
  a = book.forOwner("ann", 1600)["b-forge"];
  assert.deepEqual([a.doing, a.kind], ["Waiting on you", "need"]);
  book.note("s2", ann, { type: "permissionResolved" }, 1700);
  assert.equal(book.forOwner("ann", 1700)["b-forge"].doing, "Back to work");
  // Other owners never see it; unknown sessions are not tracked.
  assert.deepEqual(book.forOwner("bob", 1700), {});
  assert.equal(book.note("s9", undefined, { type: "toolStart", tool: "bash" }, 1700), false);
  // The end of a turn clears it; a session that went quiet past the TTL drops out.
  assert.equal(book.note("s2", undefined, { type: "done" }, 1800), true);
  assert.equal(book.forOwner("ann", 1800)["b-forge"].doing, "Reading a.ts");
  assert.deepEqual(book.forOwner("ann", 1600 + ACTIVITY_TTL_MS + 1), {});
});

test("withActivity adds the line to its bot only; the activity reason exists and tool events do not reload the floor", () => {
  const v = withActivity({ bots: [{ id: "main" }, { id: "b1" }] }, { b1: { doing: "Building", at: 1, kind: "work" } });
  assert.deepEqual(v.bots, [{ id: "main" }, { id: "b1", activity: { doing: "Building", at: 1, kind: "work" } }]);
  assert.ok(STUDIO_REASONS.includes("activity"));
  assert.equal(studioReasonFor("toolStart", "bash"), undefined);
});
