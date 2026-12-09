---
name: mind-query
description: How to ask MIND well. Search terms only in the query, the right mode for the question, one topic per query, chains of short queries, role lenses, reading results, and when an empty result is real.
group: mind-query
triggers: \b(?:mind[_ ]query|query (?:my )?mind|search (?:my )?mind|ask (?:my )?mind|what does (?:my )?mind (?:know|say|have)|(?:not|nothing) in (?:my )?mind|answer (?:it )?as (?:a |an |my )?(?:doctor|coach|lawyer|advisor|me)|dossier on)\b
tools: mind_query, mind_context, mind_remember, mind_crm, mind_life, mind_folders_read, mind_sessions
needs: mind_query
priority: 20
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill mind-query (Dec 2026; measurements from tests on a production MIND, Sep to Dec 2026)
---
# Getting the best answers out of MIND

The same graph gives a thin answer or an excellent one depending on how the ask is built. Everything below was measured on a real,
large MIND, not theory.

## 1. The query is search terms, nothing else

Every word in `query` is used to find documents and graph entities. So it should hold only *what to find*: names, topics, titles,
dates, ids, synonyms. Keep *how to answer* (role, audience, length, format, tone) in your own reply.

Measured: the same question wrapped in agent wording ("I am an assistant... answer in this shape... under 120 words") retrieved 46%
relevant documents against 62% for the clean version, and lost in 5 of 5 pairs. Instruction words pull in documents about instructions.

```
BAD   "You are a sports doctor. Be warm and brief. What do you know about my knee and should I run?"
GOOD  "knee injury, pain, physical therapy, running, MRI, doctor visits, recovery 2026"
```

You write the answer yourself from what comes back: you have the conversation and the task, MIND has the memory.

## 2. Pick the mode by the question shape

| You want | Mode | Why |
|---|---|---|
| The text of a known document, a quote, exact wording, a number | `naive` + the document title | Hybrid and mix return entity summaries; naive returns the chunks. |
| Everything about one person, company, project or thing | `local` | Walks that entity and its neighbours. |
| Themes and patterns across everything | `global` | Searches relationships. |
| A general question, unsure where the answer lives | `mix` | Most complete, and also finds new documents still waiting for graph extraction (19/20 against hybrid's 18/20 in testing, never worse). |
| Something from the last few days | `mix` or `naive` | Hybrid cannot see documents still in the extraction backlog. |

## 3. Size the query to the job

Length is not the goal; specific terms are.

| Size | Example | Result |
|---|---|---|
| One word | "Acme" | Matches the biggest cluster with that name, often the wrong one. A first scout only. |
| One rich sentence (best default) | "Acme Roofing invoice sync failures after signature, November 2026, PR 214" | Names the entity, the aspect, the time, the ids. The target shape. |
| A paragraph of terms | names + synonyms + titles + date range | Good for broad recall (a dossier). Nouns and phrases only. |
| Thousands of characters | a brief, a spec, an email | Never in `query`. Split it into focused queries. |

Stronger: the full proper name and aliases, the document title you expect, a date range, ids (PR numbers, order numbers), the aspect
(cost, status, decision, owner). Weaker: "please", "you are", "tell me", format rules, word limits, several unrelated topics.

**One topic per query.** Two unrelated topics split the top results and both come back thin.

For `naive`, use words that literally appear in the document: its title, a title prefix such as "Lesson - Failure", a phrase it would
contain. Abstract wording matches little.

## 4. Role lenses

A role changes *what to look for*, not just how to talk. A doctor and an entertainer reading the same graph need different facts. So a
role is two things:

1. **A retrieval plan**: the 2 to 5 queries that fetch what that role needs.
2. **A voice**: kept in your reply, never in `query`.

Recipe: list what a real one would ask for first; turn each need into one clean query and pick its mode; run them in parallel; answer in
the role from what came back. Mark gaps as unknown. Never invent to stay in character.

Answering in the owner's own voice is the hardest lens. It needs their words (their messages, their notes, their sent mail, rule
documents that quote them) and their positions (decisions, rejected options), not summaries about them. On a topic MIND has nothing
about, say they have not weighed in.

**Check the subject.** MIND can hold demo data, client files and research about other people. Before using a fact, confirm the chunk is
about your subject. Different people can share a first name: use full names and never merge two people.

## 5. Chains beat one big ask

One broad query rarely finds the key facts. Chain short ones:

1. **Scout** (mix, one sentence): find the right names, titles, dates, ids.
2. **Narrow** (local or naive) with the exact names the scout found.
3. **Verify** the key claim with a second wording or a different mode, especially numbers, status, and anything you are about to act on.
4. **Synthesize** yourself.

In testing, ten variants of one broad query never surfaced the actual fix; one follow-up query built from the ids and terms in the first
answer found all of it. Modes give different slices too: for a dossier, run mix and global (and naive where wording matters) and merge.

When you write up the result, the format that held up best: extraction, not summary; one fact per line with date, exact ids and the
source title; each line tagged STATED (verbatim in a chunk) or INFERRED; where sources disagree, newer wins (write old -> new with
dates); end with GAPS and the next queries to run.

## 6. Reading what comes back

- The **Reference Document List** at the end gives the true titles. Use them verbatim in your next naive query.
- **Every fact carries a date.** When two conflict, the newer wins; say so if you rely on it. Watch for older versions of a document.
- **Entity descriptions are merged summaries** from many sources. Good for orientation, weak for exact facts. Confirm numbers in chunks.
- **Chunks are partial.** Enough to quote and identify a document, not to rebuild it.
- **Analysis blocks inside chunks** are MIND's commentary, not the owner's words. Do not quote them as theirs.

## 7. Empty or thin results

An empty result means the query missed, not that the thing does not exist. Before saying "not in MIND":

1. Re-ask with different words: aliases, the document title, a broader term.
2. Switch mode (mix, naive, local).
3. Try a narrower aspect or a date.
4. Check the specialist tool: people in `mind_crm`, projects and tasks in `mind_life`, files in `mind_folders_read`, past agent work
   in `mind_sessions`.

Then report what you searched: "Searched X, Y and Z in mix and naive; nothing on it."

## 8. Budget

- Raise `max_context_tokens` for dossiers and broad questions; leave the default for a focused lookup.
- Several narrow queries in parallel beat one wide one.
- Do not re-query what `mind_context` already gave you this conversation.

## Checklist before every call
- [ ] `query` holds only search terms: names, titles, dates, ids, aspects.
- [ ] Role, format and length stay in my reply.
- [ ] One topic per query; the mode fits the question.
- [ ] For anything that matters, a second query built from the gaps of the first.
- [ ] I read the reference list and the dates.
- [ ] Before claiming absence: re-worded, switched mode, checked the specialist tool.
