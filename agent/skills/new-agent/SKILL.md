---
name: new-agent
description: Build a new agent. A repeatable recipe for an AI agent or Daebot from a spec: check it does not exist, define, create, wire memory and routines, dry-run, then wait for a yes to go live.
triggers: (?:^|\s)/new-?agent\b|\b(?:(?:build|create|make|spin up|set up) (?:me )?(?:a |an |the )?(?:new )?(?:ai )?(?:agent|bot|daebot|assistant) (?:for|that|to|called|named)|new agent:)\b
tools: bot_manage, bot_talk, mind_query, mind_remember, mind_life_write, workflow, decide
needs: bot_manage
priority: 33
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill new-agent (Dec 2026)
---
# New agent

Turns "build and launch an agent for X" into a defined, created, tested agent with a clear launch step. The same recipe every time, so the
build is reliable rather than improvised. The test-run is automatic; going live with real customers, numbers or money waits for the user.

## The launch gate
- **Sandbox is automatic:** define it, create it, give it instructions and routines that are paused, and dry-run it on test inputs.
- **Live waits for a yes:** pointing a real phone number or inbox at it, turning on routines that message outside people, connecting
  production credentials, or deploying it to a server. State the change and how to undo it, then act on the user's go.

## Preconditions (check first, stop loudly)
1. **One agent per persona.** `bot_manage` list and `mind_query` the name and purpose. If an agent for this persona exists, extend it;
   never make a duplicate. Variants and helpers are routines or workflows under the one agent.
2. **What it needs exists.** The connectors, keys and accounts it depends on are connected. If one is missing, say exactly which and stop
   before building half of it.

## Inputs (the spec)
Take these from the request, and ask once, together, for anything truly missing. Never invent the persona's name.
- name and slug (lowercase, dashes)
- purpose: the ultimate outcome it delivers, not the literal task
- kind: an agent with a persona and judgement, or a deterministic workflow with none
- where it runs: a Daebot in the user's account, a scheduled routine, a workflow, a voice or chat channel
- memory: does it read and write the user's MIND, or keep its own space
- integrations and the credentials they need
- triggers: what starts it (a schedule, a message, a new email, a webhook, a phrase)

## The build (in order)
1. **Define.** Write its instructions: who it is, the outcome it owns, what it may do alone, what it must ask before, how it reports, what
   it logs to MIND. No placeholder text.
2. **Create.** `bot_manage` create (or create_many for a team, planning who hands work to whom first). One call writes the bot and its
   instructions.
3. **Wire memory.** Point it at the right MIND scope; seed any documents it needs to know on day one.
4. **Routines and workflows.** Add its routines with `bot_manage` add_routine, or build the workflow, with official integrations where
   they exist. Leave anything that reaches outside people paused.
5. **Dry-run.** Start a thread with a realistic test input (`bot_manage` create_thread with a message, or `bot_talk`). Check it delivers the
   ultimate outcome, logs what it did, and asks where it should. Keep the transcript as evidence.
6. **Verify.** Re-read its instructions against the spec; confirm each routine's trigger and schedule; confirm it appears on the Bots tab.

## Launch (pause here)
Show the user what was built, the dry-run evidence, and the exact launch steps with rollback (which routines turn on, which channels
connect). On their go, switch it on, watch the first real run, and log the launch to MIND.

## Report
The agent's name and slug, its purpose, routines and triggers, the dry-run evidence, and the one launch question. Then `mind_remember`
the build and add it to the user's project in MIND if they track one.

Related: review-agent (audit an existing agent), agent-checklist style go or no-go reviews, workflows.
