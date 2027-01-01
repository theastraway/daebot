---
name: slide-deck
description: Build a slide deck as one self-contained HTML file on the canvas: one idea per slide, arrow-key navigation, speaker notes, real data from MIND. For pitches, updates and talks.
group: slide-deck
triggers: \b(?:slide ?decks?|slides|pitch ?decks?|presentations?|keynote|powerpoint|pptx|google slides|deck (?:for|on|about)|make (?:me )?a deck|investor deck|sales deck)\b
tools: canvas_show
needs: canvas_show
priority: 28
output: canvas
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Slide deck

A deck is a story told one idea at a time. Each slide earns its place by moving the audience one step toward the ask. Build it as a
single HTML file on the canvas that presents well on a laptop and reads well on a phone.

## Gather (one message, not an interview)
1. `mind_query` the subject: the company, product, numbers, past decks and the words the user uses for them. Pull real figures before
   drawing a chart.
2. Read anything attached in full (`read_document` for a PDF, `view_photo` for images and screenshots).
3. Know three things: the audience, the ask, the length. Ask at most one question, only if the audience or ask is unknown. Default
   length: 8 to 12 slides for a pitch, 5 to 7 for an update.

## Method
1. Write the storyline first, as slide titles only, and check it reads as an argument: problem, why now, solution, proof, plan, ask.
   For an update: headline, what moved, what is stuck, what is next, the ask.
2. Titles are sentences that state the point ("Revenue grew 40% after the price change"), not labels ("Revenue").
3. One idea per slide: a title, then one of: three bullets of at most eight words, one chart, one big number, one quote, one image.
4. Charts are inline SVG drawn from the data in the page, with labelled axes and the source in small type. No external libraries.
5. Speaker notes for every slide: two to four sentences of what to say, kept in a hidden `aside` per slide and shown with the N key.
6. Images: use the user's assets or https URLs they gave. Generate one with `image_generate` only if the user wants it; never use stock
   images that pretend to be the user's product or team.

## Build
- One complete HTML document: inline style and script, no external fonts, scripts or fetches (the canvas cannot load them).
- 16:9 slides scaled to fit the viewport; on a narrow screen the slides stack vertically and scroll.
- Navigation: Left and Right arrows, Space, Page Up and Page Down, Home and End; click the right half for next, left half for back;
  a slide counter "3 / 10"; N toggles the notes; F toggles fullscreen. The current slide is kept in the URL hash.
- Print: a print stylesheet puts one slide per page, so "Print to PDF" makes a handout.
- A clean type scale (system-ui), one accent colour, generous margins, and strong contrast. A deck for a brand (MIND, a client) has ONE look, the brand's own: no `prefers-color-scheme` version.

## Quality bar
- Every number comes from MIND, an attached file or the user's message, with its source on the slide. Never invent traction, revenue,
  logos or quotes. A missing number shows as a gap, and the reply says which ones the user must fill.
- No slide has more than about 30 words on it, notes aside.
- The last slide is the ask: what you want from this audience, and by when.
- Spelling of names, products and companies matches the user's own usage.

## Output
- `canvas_show` with kind html and a stable id like `deck-<topic>`; reuse the id for every revision so the deck updates in place.
- In the chat: one line with the slide count and the storyline in a sentence, then the list of placeholders to fill, if any.
- If the user wants a file, on the desktop write it with `write_file` to the folder they name (default the current project folder).

## Save to MIND
Save the storyline, the key numbers used and their sources as a MIND document (`mind_remember`, type document, "Deck - <topic>"), so the
next deck or the follow-up email starts from the same facts.

## Sharing
Sending the deck, uploading it anywhere or sharing a link needs the user's explicit yes first.
