# Bundled skills

A skill is a `SKILL.md` under `skills/<name>/`: data, not code. The loader (`src/skills/index.ts`) reads every one at start, refuses a body that
carries a secret or tries to override the kernel, and hands the system prompt the full text of a skill only on turns that are about it
(its focus group, its own `triggers`, a tool it names used in the last rounds, or the user naming it). Every other turn carries one index line.

Frontmatter keys: `name` (slug), `description` (one line, the index text), `group` (a focus group from `src/focus.ts`, default the skill's own
name), `triggers` (a case-insensitive regular expression on the message), `tools` (tool names whose recent use loads the skill), `needs` (the
skill is offered only when the session has one of these tools), `priority` (lower loads first and wins the per-turn budget, default 50),
`output` (`canvas`: the result is a deliverable shown on the Workspace canvas; see below), `license` and `source` (provenance). An operator adds a directory of extra skills with `DAEBOT_SKILLS_DIR`; a same-named skill there replaces the bundled one.

Borrowed skills keep their copyright line as the first line of the body and have a row in `THIRD-PARTY-NOTICES.md` (SPEC section 7).

## What is bundled

- Everyday: morning-brief, daily-planner, calendar, inbox-triage, follow-ups, weekly-review, meeting-notes.
- Work output (shown on the canvas, saved to MIND): build-and-show, report-writer, slide-deck, dashboard, data-analysis, landing-page,
  web-app, proposal-writer, document-review, contract-review, spreadsheet-builder, sop-writer, case-study, blog-post, press-release,
  newsletter, email-sequence, ad-copy, survey-builder.
- Data and files: sheets-analyst (Google Sheets and Excel through a connector, a MIND-synced file or an upload), drive-files (Google
  Drive, OneDrive and Dropbox through MIND sync or a connector).
- Money: month-end-close, cash-flow-forecast, budget-review, invoice-follow-up, pricing-analysis.
- Funding and bids: grant-writer, rfp-response, business-plan.
- People: hiring, onboarding-plan, performance-review, policy-writer, resume-writer.
- Customers and operations: customer-health, incident-postmortem, launch-plan, event-planner.
- Business: lead-research, crm-pipeline, support-reply, competitive-analysis,
  social-calendar, seo-audit, research.
- Personal: goal-breakdown, travel-planner, tutor, decision-helper.
- Builders: build-protocol, verification, review, change-impact, conventional-commits, debug-end-to-end, ship-pr-safely,
  codebase-explainer, write-tests, dependency-audit.
- Property claims: claim-intake, claim-documents, estimate-review.
- Media: media-studio, media-workflows, blendit (BlendIt: 3D camera blockout and previz for AI video, beats to storyboard to
  per-beat HappyWan; Blender optional) and one card per image or video model (media-*). World intel: gods-eye.

Deliverables (`output: canvas`): the skill text in play ends with a delivery line (show it with canvas_show; or, with no canvas in the
session, give it in the chat as markdown), and the loop moves a final draft that is the document itself onto the canvas once
(`src/skills/deliver.ts`). The system prompt carries the full text only of the skills the message is about; the rest are a compact
index (name and one short line; the media model cards share one line), and the model reads any of them on demand with `skill_load`.

Every skill that sends, posts, pays, books, publishes, merges or deletes says so and waits for the user's explicit yes; the kernel
enforces the same gate. `test/skills/catalog.test.ts` checks that every skill parses, every tool it names exists, and that the everyday
skills wake on the phrases people actually use.
