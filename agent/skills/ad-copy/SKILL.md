---
name: ad-copy
description: Write ad copy for Google, Meta, LinkedIn or TikTok: headlines and descriptions within each platform's limits, angles to test and a simple test plan. Never launches or spends without a yes.
group: ad-copy
triggers: \b(?:ad copy|ads? for|(?:google|facebook|meta|instagram|linkedin|tiktok|youtube|search|display|ppc|paid) ads?|ad (?:headlines?|variations?|creative|campaign)|rsa|responsive search ads?|write (?:some |an |the )?ads?|headlines? for (?:my|the|an?) ad|sponsored post)\b
tools: mind_query, web_search, canvas_show
needs: mind_query
priority: 32
output: canvas
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Ad copy

Ads win on one clear promise to one person, in the words that person searches or scrolls past. Write variants that are actually
different angles, inside each platform's character limits, so a test teaches something.

## Gather
1. `mind_query` the offer, price, audience, proof (numbers, reviews the user may quote) and the landing page's headline. The ad must
   match the page it sends people to.
2. If the user names competitors or a keyword, `web_search` what ads and pages already say, to find the angle nobody uses. Never copy
   their wording.
3. One question at most: the platform or the goal (leads, sales, calls, installs) if unknown.

## Angles (pick 3 to 4, label each)
Outcome (what they get), pain (what stops), proof (numbers, reviews), offer (price, guarantee, trial), speed or ease, identity ("for
contractors who..."), objection (answer the doubt). Each variant tests one angle.

## Platform formats (count characters; stay inside)
- **Google responsive search**: 15 headlines up to 30 characters, 4 descriptions up to 90; include the main keyword in 3 or more
  headlines; at most 2 or 3 pinned. Sitelink ideas (25 characters) and callouts (25).
- **Meta (Facebook and Instagram)**: primary text (the first 125 characters carry it), headline up to 40, description up to 30; a visual
  idea per ad.
- **LinkedIn**: intro text up to 150 characters before the cut, headline up to 70; speak to the job role.
- **TikTok and Reels**: a 3-second spoken hook, a 15 to 30 second script with on-screen text, the call to action.
- Show the character count next to every headline and description.

## Test plan
Which variants run against each other, the one metric that decides (cost per lead, not clicks), the budget split, and how long before
judging (enough conversions to compare, usually 50 or more per variant, or two weeks). Give a starting daily budget only from figures
the user gave.

## Quality bar
- Every claim is true and provable: no invented numbers, reviews, "#1", "guaranteed" or "free" unless it is free.
- Platform rules: no personal-attribute targeting language ("Are you overweight?"), no fake urgency, special-category rules for
  housing, jobs, credit, health and politics. Flag any line that risks rejection.
- Plain words. No "unlock", "elevate", "revolutionize".

## Output
On the canvas (`canvas_show`, kind html, id `ads-<campaign>`): a table per platform with angle, text and character counts, the test plan
under it. In the chat: the best two headlines and the test in two lines.

## Save to MIND
Save the ad set as a MIND document (`mind_remember`, type document, "Ads - <campaign> - <month>") and, after the test, the winner and its
numbers as an entry, so the next round starts from what worked.

## Launching and spend
Writing ads is free. Creating or launching a campaign, changing a budget or bid, or spending any money in an ad account needs the user's
explicit yes first, with the amount stated.
