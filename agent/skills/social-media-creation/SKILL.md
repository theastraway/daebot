---
name: social-media-creation
description: Write one original social post. LinkedIn, X, Threads, Instagram or the MIND feed, built from several MIND queries and a real insight; drafts only until the user says post.
group: social-media-creation
triggers: \b(?:write (?:me )?(?:a |an )?(?:linkedin |x |threads |instagram |facebook |social )?(?:post|tweet|thread|caption)|make (?:me )?a (?:linkedin |social )?post|draft (?:a |the )?(?:post|tweet|thread|caption)|(?:linkedin|threads) post (?:about|on)|tweet (?:about|this)|post (?:about|on) (?:this|that|our|my))\b
tools: mind_query, mind_context, mind_remember, mind_social
needs: mind_query
priority: 33
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill social-media-creation (Dec 2026)
---
# Social media creation

For writing one post. Planning weeks of content across platforms is social-calendar; this skill is how each post gets written. A good post
is creativity plus originality plus a pattern or insight synthesized from what actually happened, never a copy of a template shape.

## Do this
1. Load the user's voice and rules: `mind_context` (user, rules, recent) and `mind_query` their own social guidelines if they keep one.
2. Run at least five distinct `mind_query` calls before drafting:
   - What actually happened recently that is worth saying?
   - How does this person actually talk? (past posts, messages, any "template posts" lessons)
   - What have they already posted or drafted on this? (never repeat it)
   - What patterns or insights exist in their work that are not already on their homepage?
   - What is currently true and live? Verify any claim against a real source before using it.
3. Synthesize. Name the pattern. Invent the form for this insight instead of filling a known shape.
4. Originality kill test: if the draft only restates the homepage, clones the last draft, or uses a revoked or stock phrase, it fails.
   Rewrite it.
5. Show the draft. Post only if the user said post, share, tweet or publish for this one; then use their posting tool (`mind_social` for
   the MIND feed) and return the live link.

No topic given: find a real moment in their recent work or life. Do not invent a category thesis.

## Do not
- Hook 1/2/3 formulas, story/expertise/opinion/data machines, carousel architecture.
- Stock lines: "Here's the thing nobody says out loud", "The advice you'll hear vs what actually works", "Excited to share", forced question CTAs.
- Competitor stack lists, thesis couplets, one query and done.
- Fabricated numbers or results. Features that are not live. Pending patents stated as granted.

## Platform notes
- LinkedIn: links in the first comment, not the post body. A company page and a personal feed are different targets: confirm which.
- X: one idea; a thread only when the insight truly needs steps.
- Instagram: the caption serves the image; the first line must stand alone.
- Scheduled posts default to the next good slot unless the user says "post now".

## After
Log what was posted (or why a draft was rejected) with `mind_remember`, so the next post knows what was said and what the user disliked.
