---
name: newsletter
description: Write an email newsletter issue from what actually happened (MIND notes, wins, links): subject lines, a lead story, short sections and one call to action. Drafts only; never sends without a yes.
group: newsletter
triggers: \b(?:(?:write|draft|our|this month's|this week's|next|monthly|weekly|quarterly|customer|client|company|member|donor) newsletter|newsletter (?:issue|draft|for|about|email|ideas)|(?:this|next) (?:week's|month's) (?:issue|email|update)|monthly (?:email|update) (?:to|for) (?:customers|clients|subscribers|members|donors)|(?:customer|client|member|donor|team|company) (?:update|newsletter) email|substack (?:post|issue)|beehiiv|mailchimp (?:email|campaign))\b
tools: mind_query, web_search, canvas_show
needs: mind_query
priority: 32
output: canvas
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Newsletter

People open a newsletter because the last one was worth it. Each issue needs one story worth reading, a few useful short items, and one
thing to do, in the sender's voice, built from what really happened.

## Gather
1. `mind_query` what happened since the last issue: launches, wins, customer stories, events, lessons, numbers the user shares
   publicly, and the last two issues (to match voice and avoid repeats).
2. Links or news the user mentions: read them (`web_fetch`) before summarizing; for industry news, `web_search` and cite the source.
3. The audience and the one action for this issue (reply, book, buy, attend, donate). Ask once only if the action is unknown.

## Shape
- **Subject line** plus two alternatives (under 50 characters; specific, not clickbait) and preview text (under 90).
- **Opening**: two or three sentences, personal, why this issue matters now.
- **Lead story**: 150 to 300 words: a customer result, a lesson, a behind-the-scenes decision. One idea, a concrete detail, a takeaway.
- **Short items** (2 to 4): one or two sentences each, a link each.
- **Call to action**: one, specific, with the link or the reply ask.
- **Sign-off** in the sender's name; footer with unsubscribe and the sender's address for marketing email.

## Quality bar
- Every fact, number and quote comes from MIND, the user or a cited source; no invented testimonials or stats.
- Customer names and stories only with permission noted in MIND, otherwise anonymized ("a roofing company in Ohio").
- Skimmable on a phone: short paragraphs, bold the first words of items, no walls of text.
- Same voice as past issues: their greeting, their sign-off, their level of formality.

## Output
The issue on the canvas (`canvas_show`, kind html, id `newsletter-<yyyy-mm>`), styled like an email at 600px wide with a plain-text version
under it. In the chat: the chosen subject line and the call to action in one line.

## Save to MIND
Save the final issue as a MIND document (`mind_remember`, type document, "Newsletter - <date>") so the next issue knows what was covered.

## Sending
Sending the issue, scheduling it in an email platform, or importing a subscriber list needs the user's explicit yes first.
