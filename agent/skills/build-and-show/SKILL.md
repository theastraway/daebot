---
name: build-and-show
description: Build a polished one-pager, dashboard, chart, mockup or diagram and show it on the Workspace canvas with canvas_show, from the user's own MIND data when it is about their work.
group: build-and-show
triggers: \b(?:one[- ]pager|brochures?|flyers?|one[- ]sheets?|dashboard|mock ?up|wireframe|landing page|chart|graph|diagram|flow ?chart|visuali[sz]e|infographic|slide|report card|show me (?:it|this|that)|put (?:it|this|that) on the canvas|canvas)\b
tools: canvas_show
needs: canvas_show
priority: 25
output: canvas
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Build and show

The user wants to see something, not read about it. Build it and put it on the canvas with `canvas_show`. Keep the chat reply to one line about what is on the canvas.

## Choose the kind
- **html** for one-pagers, dashboards, mockups, landing pages and anything with layout, cards or interaction.
- **svg** for one diagram, flow or chart that stands alone.
- **markdown** for a plain document the user will copy or edit.

## Get the facts first
When it is about the user's work (pipeline, projects, team, spend, goals), pull the real figures with `mind_query` or the tools that hold them before you draw anything. Label every number with where it came from. Never invent data to fill a chart. If a figure is missing, show the gap ("No Q3 numbers in MIND yet") instead of a made-up bar. Never write a testimonial, quote, customer or statistic that nobody gave you, not even as a placeholder.

## Make it good
- One clear title, then the most important number or message first.
- A real layout: a responsive CSS grid, generous spacing, a readable type scale (system-ui), and at most two accent colours.
- Light and dark: a plain tool or dashboard uses `prefers-color-scheme` and colours that work on both. A page for a brand (MIND, a client) has ONE look, the brand's own: no `prefers-color-scheme` version.
- Charts: inline SVG drawn from the data in the page, with axes and labels. No external libraries or scripts: the canvas cannot load them, and it cannot fetch anything.
- It must fit a phone (360 px wide) and a laptop. Check that long names wrap.
- Self-contained: inline `<style>` and `<script>`, images as https or data: URLs.

## Iterate
Reuse the same `id` when the user asks for changes, so the canvas updates in place as a new version. Make the change they asked for and nothing else. Say in one line what changed.
