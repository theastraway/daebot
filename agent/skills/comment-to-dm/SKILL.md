---
name: comment-to-dm
description: Comment-keyword auto-DM flows. "Comment PROMPT and we'll DM it to you" automations on Instagram or Facebook through Blotato's REST API, for any brand, created off and switched on only with the post.
group: comment-to-dm
triggers: \b(?:comment[- ](?:to|for)[- ]dm|comment (?:a |the )?(?:keyword|word) (?:to get|for)|auto[- ]?dms?|auto[- ]?dm automations?|dm automations?|keyword (?:dm|auto[- ]?reply)|blotato (?:dm|automation)s?|we'?ll dm (?:it|you))\b
tools: bash, web_fetch, mind_query, mind_remember
needs: bash
priority: 38
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill comment-to-dm (Dec 2026)
---
# Comment-to-DM automations

A post says "Comment PROMPT and we'll DM it to you"; anyone who comments the keyword gets a DM with a link. This skill sets those flows
up, checks them and switches them on, for any brand whose accounts are connected in Blotato. Use the REST API at
`https://backend.blotato.com/v2` (header `blotato-api-key`); a Blotato MCP connector, if connected, has been unreliable for DM flows.

## What it can and cannot do
- **Instagram and Facebook only.** Blotato auto-DMs on IG accounts and FB pages.
- **No auto-DM on X, Threads, TikTok, LinkedIn or YouTube.** There, put the link in the first reply or comment ("prompt in the reply").
- **Triggers** (at most 2 per flow): `comment-received` with keyword(s), on one post (`postId`) or on any post (`postId` null), and
  `message-received` when someone DMs the keyword.
- **DM text** is at most 640 characters, with up to 3 URL buttons whose titles are at most 20 characters. A long prompt or guide never
  goes in the DM: host it on a page with a stable URL and DM the link.
- **Optional:** `followGate` (ask for a follow before the link), `openingDm` (a first DM with a send button, which Meta needs for cold
  commenters on some accounts), `commentReply` with 3 to 6 public reply variants ("Sent! Check your DMs").

## Setup for a brand (once)
1. The brand's IG or FB account is connected in the brand's Blotato workspace. Reconnect it if comment or DM permission fails.
2. The workspace API key lives in the user's credential store or an environment variable (for example `BLOTATO_API_KEY`), one per
   workspace. Never write a key into chat, MIND, a repo file or this skill.
3. `GET /users/me/accounts` lists the connected accounts; note the Instagram account id.

## Endpoints
- `GET /dm-automations` lists flows; `GET /dm-automations/{id}` shows one.
- `POST /dm-automations` creates one. Body: `accountId`, `name` (max 60), `platform` (instagram or facebook), `target`
  (`{"targetType": platform}`, plus `pageId` for Facebook), `dmMessage`, `buttons` (`[{"title","type":"url","url"}]`), `triggers`
  (`[{"type","keywords":[lowercase],"postId","isActive":true}]`), `isActive: false`, and the optional blocks above.
- `PATCH /dm-automations/{id}` with `{"patch": {...}}` changes it: `{"isActive": true}` switches it on; a new `triggers` array (with
  `postId` set on the comment trigger) limits it to one post.
- `GET /posts?accountId=...` lists published Blotato posts (the Blotato post id, not the Instagram one).
- `GET /dm-automations/{id}/analytics` and `/runs` show what it sent.

## Recipe for each post
1. **Check what exists:** list the flows. Reuse one; never stack two flows on the same keyword and account.
2. **Host the payload:** the prompt or guide goes on a page with a stable URL (a MIND Prompts page, the brand site).
3. **Create the flow switched off:** keyword, DM text, one button to the URL, comment-reply variants if wanted.
4. **After the post is live:** find its Blotato post id, attach the flow to that post, then switch it on. Leave the trigger on any post
   only when the keyword is unique to the campaign.
5. **Test:** comment the keyword from a second account, confirm the DM arrives, then read the runs.
6. **Keep it in MIND** (`mind_remember`): flow id, account, keyword, URL and post, so the next session can find, check or switch it off.

## Rules
- Switching a flow on makes it message the public, so it needs the user's explicit yes, the same as posting. Create flows off; switch
  them on when the post goes live on the user's word.
- The caption's call to action matches the keyword exactly (`Comment PROMPT`).
- Every promise in the DM is true. If it says "one prompt", it links one prompt.
- To answer "do we have DM automations set up", list the flows for each workspace and report name, keyword, on or off, and post.
