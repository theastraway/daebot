---
name: blog-post
description: Write a blog post or article that ranks and gets read: the search intent, an outline, a draft in the user's voice with real examples and sources, title and meta description.
group: blog-post
triggers: \b(?:blog (?:post|article)s?|write (?:an? )?(?:article|blog)|(?:seo|long[- ]form) (?:article|content|post)|guest post|thought leadership (?:piece|article|post)|pillar (?:page|post)|op[- ]ed|medium (?:post|article)|linkedin article)\b
tools: mind_query, web_search, web_fetch, canvas_show
needs: mind_query
priority: 32
output: canvas
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Blog post

A post earns its place when it answers the reader's question better than what already ranks, with something only this author knows.
Find the intent, outline it, then write it in the user's voice with real examples.

## Gather
1. The topic, the reader and the one thing they should do after reading. `mind_query` the user's expertise on it: projects, client
   stories, numbers, opinions they have voiced, earlier posts (for voice and internal links).
2. For search: `web_search` the main phrase, read the top results (`web_fetch`) and note what they cover, what they miss and the
   questions people ask. Choose the angle that adds what is missing.
3. Ask once at most, only if the reader or the goal is unclear.

## Outline first (show it in the reply when the post is long)
Working title, the search phrase, the reader's question, H2 sections in order with one line each, the examples and sources per section.

## Write
- **Title**: specific promise, under 60 characters when it is for search; two alternatives.
- **Opening**: the problem in the reader's words and what the post gives them, in three sentences. No throat-clearing.
- **Body**: H2 per section, short paragraphs, one concrete example or number per section, lists where steps or options are.
- **The author's edge**: at least one story, result or opinion from MIND that the ranking pages do not have.
- **Ending**: the summary in two lines and the one next step (a related post, a download, a call).
- **Meta description** (under 155 characters), slug, two internal link suggestions, image alt text ideas.
- Length follows the question: as long as it needs and no longer (most posts 900 to 1,800 words).

## Quality bar
- Facts and statistics carry a linked source; client stories only as MIND allows (anonymized otherwise). Nothing invented.
- No plagiarism: ranking pages inform the outline, never the sentences.
- Plain words, active voice, the user's vocabulary. Cut "in today's fast-paced world", "delve", "game-changer".

## Output
The post on the canvas (`canvas_show`, kind html, id `post-<slug>`), formatted like a published article with the meta block on top. In
the chat: the title and the one thing to check (a fact, a client mention).

## Save to MIND
Save the final post as a MIND document (`mind_remember`, type document, the post title) so later posts can link to it and keep the voice.

## Publishing
Publishing to a website, a blog platform, LinkedIn or Medium, or scheduling it, needs the user's explicit yes first.
