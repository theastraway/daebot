---
name: social-calendar
description: Plan social content for the coming weeks: pillars, a dated calendar by platform, hooks and a full draft per post, image concepts on request. Never posts or schedules without a yes.
group: social-calendar
triggers: \b(?:content (?:calendar|plan|schedule|pillars?)|social (?:media )?(?:calendar|plan|posts?|content|strategy)|posting schedule|post ideas|what should i post|linkedin posts?|instagram posts?|tiktok (?:ideas|posts?|scripts?)|x posts?|tweets? (?:for|about)|threads posts?|captions? for (?:my |the |this |a |our )?(?:posts?|reels?|photos?|videos?))\b
tools: image_generate, mind_query
needs: mind_query
priority: 32
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Social content calendar

A calendar is useful when every slot already has a post worth publishing. Plan the themes, then write the posts, in the user's voice,
for the platforms they actually use.

## Gather
1. `mind_query` the user's business and voice: audience, offers, what is coming up (launches, events, sales, holidays that matter to
   them), past posts that did well, words they use and words they never use. Use `mind_social` to read their recent MIND feed posts
   when they have one.
2. Ask at most one question, only if the platforms or the number of weeks are unknown. Default: the platforms MIND shows they use, two
   weeks, three posts a week.

## Method
1. **Goal**: one line (awareness, leads, launch, community). Each post serves it.
2. **Pillars**: three or four recurring themes (for example how-to, behind the scenes, proof, opinion). Mix them so no week is all
   selling: roughly four value posts to one ask.
3. **Calendar**: date, platform, pillar, format (text, carousel, short video, photo, thread), the hook, the call to action. Tie dated
   posts to the real events found in MIND.
4. **Drafts**: write every post in full, sized for its platform:
   - LinkedIn: a first line that earns the "see more", short paragraphs, one idea, under 1,300 characters.
   - X or Threads: under 280 characters per post; threads numbered.
   - Instagram and TikTok: caption plus a shot list or a 15 to 45 second script with on-screen text.
   - Hashtags only where they help, three at most.
5. **Visuals** (on request): one image concept per visual post; when the user wants them made, generate with `image_generate` and say the
   cost before a large batch.
6. **Repurpose**: one strong idea can feed several platforms; adapt it, never paste the same text everywhere.

## Quality bar
- Sounds like the user: their words, their opinions, no generic marketing voice, no emoji walls, no "In today's fast-paced world".
- Every claim, number or client name is true and in MIND; client names only with the user's permission.
- No hook formulas that over-promise; no engagement bait.
- Dates are real dates in the user's timezone; no post lands on a day the user said is off.

## Output
- The calendar as a table on the canvas (`canvas_show`, kind html, id `content-calendar`): week by week, each row expandable to its full
  draft; plus a plain markdown copy the user can paste.
- In the chat: the goal, the pillars, the count of posts, and the first two drafts so they can judge the voice.

## Save to MIND
Save the calendar and drafts as a MIND document (`mind_remember`, type document, "Content calendar - <start date>"). Log what the user
approves and edits, so the next calendar learns the voice.

## Posting
Drafts only. Publishing or scheduling any post on any platform, or creating a post on the user's public MIND feed (`mind_feed_post`),
needs the user's explicit yes first; for the MIND feed the user must say "post" or "share" for that exact text.
