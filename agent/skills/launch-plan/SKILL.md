---
name: launch-plan
description: Plan a product, service or offer launch: positioning, audience, channels, assets, a dated countdown checklist with owners, launch-day run of show and success metrics.
group: launch-plan
triggers: \b(?:launch (?:plan|checklist|strategy|timeline|campaign)|go[- ]to[- ]market|gtm (?:plan|strategy)|(?:plan|planning) (?:the|a|our|my) (?:product |app |course |book |store |service )?launch|launching (?:a|our|my|the) (?:new )?(?:product|app|course|service|offer|book|store)|product hunt launch|release plan for)\b
tools: mind_query, canvas_show, mind_tasks_write
needs: mind_query
priority: 31
output: canvas
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Launch plan

A launch is a deadline that forces every piece to be ready at once. The plan says what the message is, who hears it where, what has to
exist before launch day, who owns each piece, and how you will know it worked.

## Gather
1. What launches, when, the price, and the goal in a number (sign-ups, sales, booked calls). `mind_query` the offer, audience, past
   launches and their numbers, email list size, social following, partners, and the assets that already exist.
2. Ask once at most, for the launch date or the goal number if missing.

## Plan
1. **Positioning**: who it is for, the problem, the promise in one sentence, three proof points, the price and the offer (launch bonus
   or deadline only if real).
2. **Audience and channels**: ranked by expected results for this user: email list, existing customers, social, partners and
   affiliates, communities, press, paid ads, Product Hunt or marketplaces. For each: the message, the format, the date.
3. **Assets**: landing page, emails (announce, reminder, last call), social posts, demo video or images, FAQ, sales or support
   scripts, tracking links. Each with owner and due date.
4. **Countdown**: T-4 weeks to T+2 weeks, dated, each task with an owner; readiness checks at T-7 days (payment, sign-up flow, emails
   tested, tracking firing) and T-1 day.
5. **Launch day run of show**: hour by hour: what posts, what sends, who watches support and comments, who fixes problems.
6. **Metrics**: the goal, the daily numbers to watch (visits, conversion, sales), and the decision points ("under 1% conversion by day 2:
   change the headline").
7. **After**: thank-yous, the results review and what to keep for next time.

## Quality bar
- Every date is real and in order; every task has one owner; nothing depends on an asset scheduled after it.
- Claims and scarcity are true; discounts and deadlines only as the user set them.
- Fits the team: a solo founder gets a plan one person can run.

## Output
The plan on the canvas (`canvas_show`, kind html, id `launch-<name>`) with the countdown as a dated table. In the chat: launch date,
goal, and the three tasks due this week.

## Save to MIND
Save the plan as a MIND document (`mind_remember`, type document, "Launch plan - <name>"). Offer to create the countdown tasks with owners
and dates (`mind_tasks_write` create), on the user's yes.

## Outward actions
Publishing pages, sending emails, posting, starting ads or contacting partners needs the user's explicit yes first, each time.
