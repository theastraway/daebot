---
name: dashboard
description: Build a KPI dashboard on the canvas from the user's MIND or their data: the few numbers that matter, trend charts in inline SVG, every figure labelled with its source and date.
group: dashboard
triggers: \b(?:dashboards?|kpis?|metrics (?:page|board|view)|scoreboard|numbers at a glance|track (?:my|our|the) (?:metrics|numbers|kpis)|health (?:check|board) (?:of|for) (?:the|my|our) (?:business|pipeline|team))\b
tools: canvas_show
needs: canvas_show
priority: 27
output: canvas
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Dashboard

A dashboard answers "how are we doing?" in five seconds and "why?" in thirty. Show the few numbers that matter, each against something
(target, last period), from real data only.

## Gather (one message, not an interview)
1. What is it for? Sales, ops, a project, personal goals, money. If unclear, ask one question; otherwise infer from the ask.
2. Pull the real figures:
   - Work and goals: `mind_life` (outcomes, tasks, stats), `mind_todos` (progress, waiting), `mind_tasks`.
   - Pipeline and people: `mind_crm` (contacts, stages, activities).
   - Anything else the user logged: `mind_query` for the latest figures and targets.
   - Their data: a pasted table, a file on the desktop (`read_file`, `bash` with Python), a PDF (`read_document`).
3. Note the date of each figure. A stale number is labelled stale.

## Method
1. Choose 3 to 6 headline KPIs. Each is a number, a comparison (vs target or vs last period) and a direction. Prefer counts and money
   the user acts on over vanity totals.
2. Under the headline row, one or two trend charts (a line for time series, bars for comparing categories), then one table of the items
   that need attention (overdue, stuck, at risk), sorted by urgency.
3. Compute every derived figure (rates, growth, totals) yourself from the raw values and check the arithmetic.
4. Pick chart types honestly: bars start at zero, no 3D, no dual axes, no pie with more than four slices.

## Build
- One complete HTML document for `canvas_show` (kind html): inline style and script, inline SVG charts drawn from a data object in the
  page, no external libraries, fonts or fetches (the canvas cannot load them).
- Layout: a responsive CSS grid; KPI cards in a row on a laptop, stacked on a phone (360 px). Numbers large, labels small, units always.
- Colour: one neutral palette plus one accent; green and red only for good and bad, never as the only signal (add arrows or text).
- Light and dark via `prefers-color-scheme`. Axis labels, gridlines and tooltips (title elements) on every chart.
- A footer: "Data as of <date>. Sources: <MIND records, files>". Each card can carry its own source in small type.

## Quality bar
- Never invent data to fill a chart. A missing series is shown as a labelled gap ("No October figures in MIND").
- Every number traces to a MIND record, a file, or the user's message.
- It must be readable on a phone and printable.
- No more than six KPIs: if the user asks for twenty, group them and say which six you put on top and why.

## Output
- `canvas_show` with a stable id like `dashboard-<topic>`; reuse it to refresh the numbers or apply changes, so it updates in place.
- In the chat: one line with the headline ("Pipeline is $84k, 12% under target; 3 deals stuck over 14 days") and what is on the canvas.

## Save to MIND
Save a short entry with the KPI values and their date (`mind_remember`, type entry, "Dashboard snapshot - <topic> - <date>") so the next
refresh can show the change since this one. Offer a routine to refresh it weekly; set it up only on the user's yes.
