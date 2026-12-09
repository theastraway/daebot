---
name: opus55-videos-mind
description: Find proven code-video prompts. Before a motion graphic, animated explainer or code-rendered video, find credited prompts in the Opus 5.5 video collection on MIND Prompts and adapt one.
group: media-studio
triggers: \b(?:opus ?5\.?5 videos?|motion graphics?|animated explainer|kinetic (?:type|typography)|code[- ]rendered video|html (?:video|animation)|product[- ]launch (?:video|animation)|(?:make|design) (?:it|this|the video) look (?:pro|professional|premium))\b
tools: web_fetch, web_search, mind_query, mind_remember, canvas_show
needs: web_fetch
priority: 46
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill opus55-videos-mind (Dec 2026); prompts credited to their creators via the public awesome-opus5-5-videos collection
---
# Opus 5.5 videos prompt collection

A community collection of 700+ prompts behind viral videos made by Claude Opus 5.5: motion graphics, 3D scenes, animated explainers and
interactive pieces, each credited to the creator who wrote it. It is the best evidence of what actually works for AI-made, code-rendered
video. Use it before designing any motion graphic, reel visual or animated explainer.

Generated-footage ads (Veo, Kling, Wan) are media-studio territory; this skill is for videos built as code (HTML/canvas/3D rendered to
frames) and for borrowing proven structure.

## Find prompts
- The MIND Prompts library at m-i-n-d.ai/prompts holds the collection as "Opus 5.5 video prompts" (signed-in MIND users can browse and
  search it; each prompt has its own page at m-i-n-d.ai/prompts/<slug>).
- The public source list is github.com/yihui-dev/awesome-opus5-5-videos: `web_fetch` its README to search by topic.
- `mind_query` the user's own MIND for prompts or methods they saved from it before.
- Search 2-4 narrow angles rather than one broad one: style ("camera moves for a 20 s explainer"), sound ("syncing music to motion"),
  process ("render, inspect, refine loop").

## Methods that recur in the strongest prompts
- One canvas and one hero object that never cuts; the scene transforms around it.
- Spring physics on motion, not linear easing; motion blur on fast moves.
- A score keyed to motion events: hits land on transitions, not on a fixed beat.
- Render, then inspect frames before export: check first, middle and last frames, fix, re-render.
- A fixed palette and type scale stated up front; text short and on screen long enough to read.

## Adapt, don't copy blindly
1. Pick 1-3 prompts closest to the user's goal. Quote what you borrow word for word and credit the creator (by @handle on X, by name elsewhere).
2. Keep the source prompt's structure (setup, hero object, beats, sound, finish) and swap in the user's subject, brand facts and lengths.
3. Fill gaps from the user's MIND (`mind_query` the brand and past rules); ask only for what is missing.
4. Build, render, inspect frames, refine. Show the result with `canvas_show` or in the chat.
5. Log what worked and which prompt it came from (`mind_remember`), so the next video starts there.

## Rules
- Never present an invented prompt as a collected one; always credit the original creator.
- Nothing gets posted without the user's explicit go.
