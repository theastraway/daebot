---
name: landing-page
description: Write and design a landing page or small website: positioning, copy and a responsive page on the canvas; on the desktop, the files in a folder. Publishing or deploying waits for a yes.
group: landing-page
triggers: \b(?:landing ?pages?|(?:home ?page|website|web ?page) copy|sales page|squeeze page|waitlist page|coming soon page|marketing site|site for (?:my|our|the)|(?:build|make|design|redo|rewrite|create) (?:me )?(?:a |the |my |our |new )?(?:site|web ?site|web ?page|home ?page|page copy|hero section))\b
tools: canvas_show, write_file
needs: canvas_show
priority: 29
output: canvas
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Landing page

A landing page has one job: get one kind of visitor to take one action. Write the words first, then design around them, then build a page
that loads fast and reads well on a phone.

## Gather (one message, not an interview)
1. `mind_query` the business or product: what it is, who buys it, prices, proof (results, testimonials the user has, logos they may use),
   the user's voice. Reuse their existing site copy if they give a URL (`web_fetch` it and read it in full).
2. Pin down: the visitor (who), the action (sign up, book a call, buy, join the waitlist), and the one promise. Ask at most one question,
   for whichever of these is missing; otherwise state the assumption at the top of your reply.
3. For a competitive market, look at two or three competitor pages with `web_search` and `web_fetch` to find what everyone says, so the
   page can say something sharper. Never copy their text.

## Method
1. **Copy first**, in this order:
   - Hero: a headline that states the outcome for the visitor (under ten words), a subline that says how, one primary button.
   - Problem: the visitor's pain in their words, three lines.
   - How it works: three steps.
   - Benefits: three to five, each an outcome, not a feature.
   - Proof: real results, quotes or numbers the user supplied. If there are none, leave a marked placeholder; never invent a testimonial,
     a customer logo, a review count or a statistic.
   - Pricing or offer, when there is one.
   - FAQ: the four objections a buyer actually has.
   - Final call to action repeating the button.
2. **Design**: one column on a phone, a clear type scale (system-ui or a font stack the user owns), one accent colour, plenty of white
   space, buttons that look like buttons. Images: the user's own, https URLs they gave, or one made with `image_generate` if they want it.
3. **Build**: one complete HTML document, inline CSS, minimal script, semantic HTML (header, main, section, footer), alt text on images,
   a meta description and title, Open Graph tags, and a real form element for sign-ups that the user wires to their own service later.
4. **Check**: widths 360 and 1280, every button and link reachable by keyboard, text contrast readable. A page for a brand (MIND, a client) has ONE look, the brand's own: no `prefers-color-scheme` version.

## Quality bar
- The headline passes the five-second test: a stranger can say what it is and who it is for.
- No claim the user cannot back. No fake urgency, no fake scarcity, no invented reviews.
- No lorem ipsum in the final version: unknown content is a visible, bracketed placeholder.
- Under about 100 KB without images; no external scripts or trackers unless the user asks for them.

## Output
- The page on the canvas with `canvas_show` (kind html, stable id like `site-<name>`); revisions reuse the id.
- In the chat: one line on what is on the canvas, the headline, and the list of placeholders the user must fill.
- On the desktop, when the user wants the files: `write_file` the page as `index.html` (plus any assets) into the folder they name, then
  tell them how to open it locally. For a repo, follow the build-protocol skill.

## Save to MIND
Save the positioning (visitor, promise, action) and the final copy as a MIND document (`mind_remember`, type document, "Landing page copy -
<product>"), so ads, emails and the next page reuse the same message.

## Publishing
Deploying, publishing, pushing to a host, changing DNS or connecting a payment or sign-up service needs the user's explicit yes first,
every time. Building and showing it never does.
