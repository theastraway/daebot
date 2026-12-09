---
name: agent-standard-update
description: Roll out a change to the agent standard. Update the owner's laws, protocols, guidelines and agent templates everywhere they live, keep the always-on file lean with full text in MIND, and log what changed.
group: agent-standard-update
triggers: \b(?:update (?:our|the|my) agent (?:protocol|standard|constitution|rules)|update (?:the|our) operating (?:constitution|standard)|add (?:this )?to (?:the|our) agent (?:standard|protocol)|propagate .{1,60} across (?:the|all|every|our) agents?|every (?:one of (?:our|my) )?agents? should (?:now |also )?)\b
tools: mind_query, mind_remember, mind_context, mind_docs, mind_life, mind_life_write, bot_manage, read_file, edit_file, grep
needs: mind_query
priority: 39
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill agent-standard-update (Dec 2026)
---
# Agent standard update: the fan-out

When the owner changes the rules their agents run by ("update our agent protocol", "every agent should also..."), one ask has to become a
coordinated change on every surface that carries those rules. Otherwise the agents drift: one bot follows the new rule, three follow the old.
The owner defines the change; this skill propagates it. It never invents rule changes of its own.

## What "the agent standard" is
Whatever set of documents the owner's agents obey. Find it first: `mind_query` "agent standard", "operating rules", "agent protocol" and
the names of any laws or protocols the owner uses. Typically:
1. The core laws or principles (a canonical MIND document).
2. The working protocols (preparation before acting, decision method, verification).
3. The shared guidelines document (versioned).
4. Agent templates: the instruction files new agents are created from.
5. Each live agent's own instructions (Daebots via `bot_manage`, repository agent files).
6. Any always-on rules file a runtime loads every session.
A change to any one of these is a change to the standard.

## The procedure (in order)
### 1. Prepare
- `mind_context`, then `mind_query` the current canonical state of the component being changed.
- Classify the change: which component is the source of truth for it, and which only mirror it.
- Open a LIFE outcome for the change (`mind_life_write`): "<change> - <date>", status in progress.
- If the change touches several components in non-obvious ways, confirm scope with the owner in one message first. Otherwise proceed.

### 2. Change the source of truth
Apply the change to the canonical document for that component. Keep the owner's wording where they gave it.

### 3. Mirror it
Apply the same change everywhere that repeats that text: the guidelines, the templates, each always-on rules file, and every live agent
whose instructions carry the old version. Keep a list of each surface touched. Agents created from a template inherit on their next
material update unless the owner asks for all of them now.

### 4. Update the canonical MIND document
Save a new version of the touched component as a private MIND document so `mind_query` returns the new text. Title it
"<Component> - Canonical v<N>". Mark the previous version superseded rather than leaving two competing copies.

### 5. Bump versions
Bump the version line of each versioned document and add a one-line row to its changes section saying what changed and why.

### 6. Record the rule
Save the new rule as a private MIND entry: the rule, why it exists, and how to apply it. A rule without its reason gets misapplied.

### 7. Close out
Complete the LIFE outcome, then `mind_remember` (private entry) naming the component, the version bump, every surface touched and the new
document ids. Report those to the owner: surfaces, versions, ids. Not a recap of steps.

## Boundaries
- Does not decide what the rule should be. The owner does.
- Additive by default: never delete or rename a component of the standard without an explicit instruction.
- Not for typo fixes. Only real changes to the rules. If unsure whether it counts, ask.

## Keep always-on files lean
A rules file loaded on every turn costs attention every turn. Keep in it only a one-line summary per component, the gates that must fire
at the moment of action, and a pointer to the full text in MIND. Bodies live in MIND and are read on demand.
