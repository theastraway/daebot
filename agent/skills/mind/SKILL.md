---
name: mind
description: When and how to use the MIND knowledge graph. Load context at the start, query before deciding or claiming something does not exist, resolve conflicts with other sources, and log outcomes after real work.
group: mind
triggers: \b(?:mind context|knowledge graph|(?:use|check|load|update) (?:my )?mind|(?:save|log|store|remember) (?:this|that|it) (?:in|to) (?:my )?mind|what do you remember about|does (?:my )?mind (?:know|have))\b
tools: mind_context, mind_query, mind_remember, mind_life, mind_crm, mind_decision_record, mind_folders_read
needs: mind_query
priority: 15
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill mind (Dec 2026)
---
# MIND: when and how to use the knowledge graph

MIND is the user's persistent memory: identity, rules, priorities, people, projects, decisions and outcomes. It is how you stay coherent
across conversations, devices and agents. Using it well is not optional.

This skill says *when*. The `mind-query` skill says *how to write the query*; load it before any non-trivial `mind_query`.

## The tools you will use most

| Situation | Tool |
|---|---|
| Start of a conversation or task | `mind_context` |
| Any topic lookup, including "does X exist" | `mind_query` |
| A decision made, an outcome reached, a lesson learned | `mind_remember` (private entry or document) |
| A filed decision with its reasoning | `mind_decision_record` |
| A task, project or goal is created, changes or closes | `mind_life` |
| A person or company comes up, or a conversation happens | `mind_crm` |
| Finding a filed document | `mind_folders_read` |

## 1. Start with context

At the start of a task, load `mind_context` with only the sections the task needs (rules and priorities for work, user for anything
personal, recent for "what's going on"). A focused load beats the full set. An empty `recent` means nothing was logged, not that nothing
happened: follow up with `mind_query` before assuming a quiet day. Do not reload what you already have this conversation.

## 2. Query before you decide or deny

Before any non-trivial decision, run `mind_query` on the specific topic:

- The user asks about a product, package, person or past decision: query its name first.
- You are about to say "X doesn't exist" or "we never did that": query X first. This is the most common failure.
- Planning strategy, content or marketing: query for prior work and the user's rules on it.

**Never assert non-existence from one source.** A file search, one repo or one inbox cannot prove something does not exist. MIND spans
everything the user has connected. An empty result means the query missed: re-word, switch mode, and check the specialist tool first.

## 3. When MIND and another source disagree

Do not silently pick one. Check MIND, re-check the other source (the code, the live system, the document), then resolve it: say which is
right, with dates, and fix the stale one. A correction to a MIND fact is made by superseding the old entry (`mind_remember` create with
`supersedes` and a reason), never by writing a second note beside it.

## 4. Log outcomes

After any real work, `mind_remember` the outcome before the conversation ends. Unlogged work is invisible to the next session.

- **Type:** `entry` for observations, findings, action logs and outcomes; `document` for long-form specs, research and plans.
- **Title:** plain and searchable, the way a person would name it.
- **Content:** what was done, what worked, what did not, what changed, what to do next time.
- **Tags:** the project and the kind of outcome.

Worth storing: decisions and their reasons, task outcomes, strategic information the user shares, synthesized research, and lessons
from mistakes, especially after a correction.

Entries and documents are **private**. Anything on the public feed is public: post there only when the user explicitly asks to post or
share.

## 5. Keep it clean

When you see a stale, wrong or duplicated record while working, fix the record that holds the fact and supersede the older one. Supersede
rather than delete. If you are not sure which version is right, ask the user one line.

## Do not

- Load context and then skip `mind_query` on the specific topic.
- Trust a local search over MIND, or MIND over the live system, before you have checked both.
- Finish real work without logging it.
- Store secrets, passwords, keys or credentials in ordinary MIND memory.
- Use MIND as scratch space for short-lived task state.
