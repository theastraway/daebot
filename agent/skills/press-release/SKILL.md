---
name: press-release
description: Write a press release and media pitch: news-style headline, dateline, the who-what-when-why lede, a real quote, boilerplate and media contact, plus a short pitch email per outlet. Never sends without a yes.
group: press-release
triggers: \b(?:press releases?|news release|media (?:release|pitch|kit|advisory)|pitch (?:a |the |our )?(?:local )?(?:journalists?|reporters?|editors?|media|press|paper|newspaper|news ?station|magazine|podcast|blog|outlets?)|announcement for (?:the )?press|pr (?:pitch|announcement)|embargo)\b
tools: mind_query, web_search, canvas_show
needs: mind_query
priority: 33
output: canvas
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Press release

Journalists read the headline and the first paragraph, then decide. A release works when the news is in both, stated like a reporter
would write it, with facts they can check and a person they can reach.

## Gather
1. The news: what happened or will happen, when, where, who it affects, and why it matters now. `mind_query` the company facts,
   numbers, customer or partner names (with permission), founder bios and earlier releases (for boilerplate).
2. A real quote: from the person who will be named, in their words if MIND has them; otherwise draft one and mark it [quote to approve].
3. Ask once at most: whether there is an embargo date, or who the media contact is.

## The release
- **Headline**: the news in under 100 characters, present tense, no hype words. A subheadline with the strongest number or detail.
- **Dateline**: CITY, State, Month Day, Year.
- **Lede**: who, what, when, where, why in two sentences.
- **Body**: the details in order of importance; the numbers; the quote in paragraph three; a second quote from a customer or partner if
  they approved one; availability, price and links.
- **Boilerplate**: "About <Company>" in 50 to 80 words.
- **Media contact**: name, email, phone (the user's, from MIND).
- One page, two at most. "###" at the end.

## Pitch emails
For each outlet or reporter the user names (or ones found with `web_search` who covered the topic in the last six months): a subject line
with the news, three to five sentences on why it fits their beat (cite their recent story), the offer (interview, data, exclusive), the
release below. Under 150 words. Personalized per reporter.

## Quality bar
- Everything checkable: numbers, dates, names, titles correct and from MIND or the user. No "revolutionary", "world's first" unless proven.
- Quotes sound like a person, not a brochure, and are approved before release.
- Partner and customer names only with permission.

## Output
The release and pitches on the canvas (`canvas_show`, kind html, id `press-<topic>`). In the chat: the headline and what needs approval.

## Save to MIND
Save the release as a MIND document (`mind_remember`, type document, "Press release - <topic> - <date>") and, after sending, the outlets
pitched and replies as an entry.

## Sending
Sending pitches, posting the release on a wire service or website, or sharing it under embargo needs the user's explicit yes first, per
outlet or wire.
