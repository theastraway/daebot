# Autopilot architecture: a revenue loop per company, one approval inbox per owner

This file is the reusable spec. It applies to the 8 Astra companies on daebot.live now. MIND and Astra AI reuse it as the template for their own company loops. Code: `agent/src/autopilot/`. Tests: `agent/test/autopilot/`. Design decision and per-company diagnosis (Dec 12 2026): MIND doc "Astra Autopilot revenue loop diagnosis design and approval policy Dec 12 2026".

## 1. The unit: one company, one MIND, one KPI

- Each company is a Daebot account with its own MIND key and its own MIND (board project, goals doc, KPI snapshots, fact sheet).
- The company has ONE weekly revenue KPI. A company with no money path yet uses a "first conversion" KPI instead: signup, early-access request, demo booked or donation.
- The "Company goals" doc holds the KPI and its target. The channel fact sheet (tags `autopilot`, `channels`, `fact-sheet`) holds what is actually live: site, offer, checkout, social accounts, KPI feeds. Bots read both before planning, so they never ask for a channel that already exists.

## 2. The loop (CEO cycle, 08 / 12 / 16 local)

| Step | Module | What it does | Ships to |
|---|---|---|---|
| Measure | `kpi.ts` | Reads 3-5 KPIs read-only and files a dated snapshot. A source the company cannot read becomes one setup ask, never a blocker. | Company MIND |
| Plan | `core.ts`, `cycle.ts` | Picks at most 3 board items that move the behind-target KPI and hands each one to a bot by role. | Company board |
| Build | `execute.ts`, `prfile.ts` | Carries out safe steps, such as opening a draft PR that contains the real file. A day later the loop reviews its own draft (v9): a low-risk one is marked ready and squash-merged, anything else becomes one owner review to-do. | Company repo (draft PR, merge) |
| Check | `quality.ts` | A deliverable ships only at a grade of 8/10 or better, with no factual error and no unverified claim. | Board |
| Decide | `decisions.ts` | The CEO decides reversible, zero-cost items itself. Everything else becomes an owner decision. | Digest |
| Approve | `batch.ts` | One daily batch per owner across all their companies (section 3). | Owner's MIND, LIFE "Needs you" |
| Publish | Evie (Blotato) | Publishes approved posts, one tracked link per post. | Social accounts |
| Learn | `scorecard.ts` | The Monday scorecard reports each KPI week over week. A routine whose output did not ship in 7 days is cut. | Company MIND |

Rule: **ship or cut**. A routine stays only if its output reached a surface (PR, post, page, sent draft) and the KPI it targets moved, or it is still inside its first 7 days.

## 3. Approvals: one inbox per owner (v8)

- Config: `AUTOPILOT_OWNER_BATCH = {"<inbox username>": {"groups": [...owner groups], "projectId": "<project in the inbox MIND>", "hour": 9, "max": 25}}`.
- Every 5 minutes (`autopilotResume` in `gateway/index.ts`), `ownerBatch()` does two things:
  1. It applies answered decisions from the current batch to each company (`recordDecision`, open approvals only). When every decision is answered, it completes the batch to-do.
  2. Once per local day at or after `hour`, it reads the open decisions of every company in the inbox's groups and dedupes them across companies (same action, same size). It caps the list at `max` and groups it by company. It then writes ONE to-do with one `decide` comment (Approve / Reject) per decision. Yesterday's unfinished batch is completed as superseded; its open items come back in today's.
- State: `DATA_DIR/autopilot/_owner-batch.json`. The comment id of each decision maps to the company approvals it covers.
- Self-healing (v8.1): a batch whose links were lost is replaced once. A batch that could not link any decision is closed, so a tick never loops.
- Approve hands the item back to the company team. Nothing is sent, posted, bought or signed until the owner's final "send it".

## 4. Auto-approve policy (opt-in per company)

| Class | Example | Default |
|---|---|---|
| A. Internal | research, drafts, MIND notes, KPI reads | CEO decides (already in `decisions.ts`) |
| B. Reversible own-site copy behind a PR | headline, CTA text (no pricing, legal or claims text) | off until the owner opts in |
| C. Scheduling an already-approved post into a free slot | Evie calendar | off until the owner opts in |
| Never | new public post content, email to outsiders, spending, pricing, legal or medical claims, betting advice | always the owner |

Auto-posting stays off unless the owner explicitly opts in, company by company.

**Current setting (Anthony, Dec 12 2026):** daily approval batch only. Classes A, B and C are all off for all 8 Astra companies, and nothing is auto-approved. Everything outward or on a site goes through the one daily batch in LIFE "Needs you". Revisit only on his explicit opt-in for a named company.

### Operator-filed asks

An operator (not a bot) can put a change in front of the owner the same way the bots do. It files an approval to-do on the company's autopilot board project, titled `Approval needed: <action>`, with `spec.autopilot = {kind: "approval", action, to, draft, why, source, key}`. It shows in the company digest at once and in the next daily batch, and it passes through the same quality gate. Example: the Dec 12 2026 pilot link-line changes for Company K and Company Y (`work/file_pilot_asks.py` in operator to-do 283eb2ce).

## 5. Connectors per company

Each company lists its connectors in its fact sheet: social (Blotato key and account ids), inbox, payments (Stripe, Zeffy), analytics, repo, and site. When a connector needs a login, it becomes one setup ask in the owner batch (owner groups in `owner.ts` keep one ask per topic). The bot never asks again per company.

## 6. Reusing it for MIND and Astra AI

1. Create the company account and give it its own MIND key. Set its owner group (`PUT /autopilot/config {ownerGroup}`).
2. Write the goals doc (one KPI and its target) and the channel fact sheet.
3. Add the owner's inbox to `AUTOPILOT_OWNER_BATCH` (or add the group to an existing inbox).
4. Connect the KPI feed. Without it the loop cannot learn, so it comes first.
5. Watch the first week's scorecard. Cut every routine that did not ship.

Changes to this loop follow `SANDBOX.md`: sandbox first, then main.

## Content PRs never delete existing code (v9.1, Jan 1 2027)

wick-and-edge #18 rewrote the whole 46 KB `src/content/articles.ts` to add one article. MIND's MCP gateway returns at most 20,000 characters of a
tool result, so the copy the bot rewrote from was cut: Lesson 4, dozens of paragraphs and the exported `articleBySlug` / `articleWordCount`
were gone and the Vercel build failed. The old guard only refused a file cut by more than 70%, and #18 had grown overall. Now:

- **Edits, not rewrites.** A new file (or an existing one under 12,000 characters) goes whole in a `<<<FILE path>>>` block. An existing file is
  changed by SEARCH/REPLACE hunks in an `<<<EDIT path>>>` block (`parseHunks` / `applyHunks` in `prfile.ts`). The lane reads the WHOLE base
  file (`max_text: 200000` on MIND's `tools/call`; the gateway's `truncated` flag refuses the change if it still could not read it all) and
  applies the hunks to it; each SEARCH must match exactly once, or nothing is committed.
- **Guard before any branch or commit** (`validatePrFile`): refused when it deletes more than 20% of the existing file's lines, removes an
  exported name (unless the task names it), rewrites a file over 12,000 characters whole, or the file could not be read whole; plus the v7.4
  checks (parse, prose, citation marks, 70% cut). A refusal comments on the board item in MIND (the rejection log) and sends it back.
- **Build gate.** After the draft PR opens the lane reads its build status (`pull_request_read get_status`, where Vercel reports the preview
  build) for up to 4 minutes. A failed build closes the PR again and sends the item back. The v9 review merges only when the build is green
  (or the repo has no build check), waits while it is pending, and closes a red one; the CEO is never asked to review a red build.

## Draft PR review (v9, Dec 31 2026)

Draft PRs the execution lane opened used to sit unmerged (earthmind-eye #13 waited from Dec 28): the loop never merged, nothing asked anyone
to, and the outcome check settled them as "open" after six checks. Now the outcome check reviews each draft the loop opened once it is 24 hours
old (`reviewDraftPr` in `cycle.ts`, `prAutoMergeCheck` in `execute.ts`):

- **Merged by the loop** when all of these hold: one file, a docs, page or style file (`.md .mdx .txt .html .css`, not under `server/ api/
  scripts/ deploy/ config/ .github/`), at most 60 changed lines, no changed line with a script, event handler, redirect, robots meta, secret or
  `data-i18n`/`i18n` text, only the loop's own commit, no reviews or comments, GitHub says it merges cleanly, and the repo is not MINDapp, MIND
  or daebot. Then the company's CEO bot reviews the diff (thread "Autopilot: draft PR review") and must answer MERGE: it holds anything
  that would look broken on a 390 px phone, states a fact or shortcut it cannot confirm, removes content, reads as filler, or touches prices,
  legal or contact text. Only then is it marked ready and squash-merged at the head it checked (`expectedHeadSha`). A HOLD or a failed
  review turn goes to the owner.
- **Otherwise one owner to-do** ("Approval needed: Review and merge or close draft PR #N in repo") with the reasons, asked once.
- A merge GitHub refuses goes to the owner with the reason. `AUTOPILOT_PR_AUTOMERGE=0` on the service sends every draft to the owner.
- Each review writes one log line (`[autopilot <company>] draft PR <url> MERGED: ...` or `-> owner review ...`) to the service log and the
  cycle report (`prReviews`, `prAutoMerged`, `prOwnerReview`), and a comment on the board item. An unreviewed open draft is never settled
  by age or check count.
- Deploys are not part of the merge: a repo that auto-deploys from its default branch ships on merge; a hand-deployed one (earthmind-eye on DO1)
  still needs its deploy.


## The writer sees why a build failed; deploys no longer kill cycles (Jan 1 2027, to-do d3756ff9)

- **Build failure reason.** wick-and-edge #19 and #20 failed the repo's brand-guard prebuild test (the brand name hardcoded in
  `content/articles.ts`), but the lane only saw Vercel's status "Deployment has failed", so the writer repeated the mistake. On a red
  build the lane now reads the failing build's own log (`buildlog.ts`), in this order: the Vercel build log through the REST events API
  with a read token for the deployment's team (`AUTOPILOT_VERCEL_TOKENS` = `{"<team slug>": "<token>"}` or one `AUTOPILOT_VERCEL_TOKEN`,
  service env only); the company's own MIND Vercel connection (`get_deployment_build_logs`); else the repo's `package.json` `prebuild`
  command, so the writer knows which guard tests the build runs. The first error lines (at most 12, about 1,500 characters, tokens
  scrubbed) go into the revision comment, `spec.autopilot.needsRevision`, and the next work prompt ("Why the last draft PR was refused,
  in full"). Before, the next prompt only had the 300-character `last` line.
- **Cycles across deploys.** Daebot has a disk, so Render stops the old instance before the new one starts and a 40-minute cycle cannot
  drain. On Render's SIGTERM the process now marks each cycle it is running `stoppedAt` (`markShutdown` / `markStopped`, a synchronous
  write). The next process resumes a deploy-stopped cycle up to `RESUME_MAX_AFTER_DEPLOY` (6) times per mode in 3 hours; a cycle with no
  mark died in a crash and keeps the one-resume budget (`RESUME_MAX_PER_WINDOW`, the Dec 28 crash-loop guard). At most 2 resumed runs at
  once, as before. Work a cut-off run already finished stays finished on the board; the resumed run redoes what was in flight.
