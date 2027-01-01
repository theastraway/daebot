---
name: mind-ui-design-standards
description: MIND's web page standard. For any website, landing page or webpage: write a complete Page Build Spec (sections, motion, color, type, assets, mobile, verification) first, then build the whole page.
group: mind-ui-design-standards
triggers: \b(?:mind[- ]?brand(?:ed|ing)?|on[- ]brand|brand(?:ed|ing) (?:page|look|style|colou?rs?|guidelines?)|brochures?|flyers?|one[- ]sheets?|sell sheets?|(?:increase|improve|upgrade|redo) (?:the )?design|design (?:it )?(?:10|ten) ?x|10x (?:the )?design|(?:build|make|design|redesign|create) (?:me )?(?:a |an |the |my )?(?:website|web ?site|landing page|web ?page|home ?page|marketing page|site)|make (?:it|this|the page) look (?:good|great|better|premium)|page build spec|cinematic (?:site|page))\b
tools: canvas_show, image_generate, write_file, edit_file, bash, mind_query, mind_remember
needs: canvas_show
priority: 28
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill mind-ui-design-standards (Dec 2026)
---
# MIND UI design standards: the Page Build Spec

When someone asks for a website, landing page or any rendered web page, the answer is not "I built a hero, what next?" It is a complete,
cinematic page shipped in one pass. The way there is to write the whole page down first, as a Page Build Spec, then build every line of it.
"Make it look good" means: you already know to spec every section, entrance, transition, color interaction and image up front, and to
generate the assets you need instead of asking for them.

## The loop
Spec the whole page, confirm the spec, generate assets, build every section, verify (desktop, mobile, build), ship, remember, report.

## 1. The Page Build Spec (before any code)
One written spec the user can scan and correct in one read. Be specific: name the easing, the hex, the asset, the breakpoint.
If the user's brand or past pages are in MIND, `mind_query` them first and use their real palette, fonts and voice.

**1.1 Section inventory.** Every section top to bottom: name and one-line purpose, content (headline, copy, CTA, data, media), layout
(grid, alignment, full-bleed or contained, asymmetric or centred). A typical landing page: nav, hero, statement or proof, feature lineup,
social proof, primary CTA, partners, footer. No section ships unplanned.

**1.2 Motion, per section.**
- Entrance: fade-up, mask reveal, split-word stagger, slide-in from outside, scale-in, with the easing (`power3.out`, `back.out(1.3)`) and
  duration and stagger.
- Scroll: pinned and scrubbed, parallax, or one-shot on enter. Scrubbed motion uses eased catch-up (`scrub: 1.2`), never `scrub: true`,
  which twitches frame to frame.
- Pinning: pin with GSAP ScrollTrigger `pin: true`, not CSS `position: sticky`. An ancestor with `overflow-x: hidden` silently breaks
  sticky. ScrollTrigger pins with `position: fixed`, which a transformed ancestor (`transform`, `filter`, `perspective`, `will-change`,
  `contain`) breaks instead, so audit the chain.
- Hover and tap states, with the exact mechanism. Do not redesign a working interaction to fix a defect that is really in an asset.
- Hand-offs between sections (overlap, wash, carry-through).
- `prefers-reduced-motion`: a calm fallback, and a reveal fallback timer so content never stays hidden.

**1.3 Color system.** Exact hex for every role and how colors behave on state change (hover washes, accent reveals, scrims over imagery,
blend modes). Text over images always gets a scrim; meet contrast minimums; never rely on color alone. State light, dark or both.
MIND's own palette: cream `#F8ECDC`, MIND red `#F43F3F` (primary: CTAs, brand marks), MIND blue `#397DA4` (second accent: focus,
selection, links, info, chart series 2; dark mode `#6FAACB`; AA text `#2E6687`), near-black plate `#0c0c0c` with a faint red glow (the signature background), white at low opacity for
hairlines. Red leads, blue supports. For anyone else's work, use their real brand palette, never an approximation.

**1.4 Typography.** Display and body families (MIND: extra-bold uppercase sans for headers, Playfair Display italic for accent words),
sizes across breakpoints, tracking, leading, treatments (split-word reveals, italic accents, tabular mono for data).

**1.5 Imagery and assets: generate, don't ask.** For every visual, decide the source in the spec: generate it (`image_generate`), edit an
existing member of a set so geometry and lighting stay identical across the series, or composite the real file. Official logos are always
the real file, never an AI approximation. For assets that must overlay cleanly, generate on flat green and key it out. List each asset:
filename, what it shows, aspect, how it is made.

**1.6 Responsive.** Behaviour at about 390 px, tablet and desktop for every section: stack order, type scale, which motion simplifies,
touch targets, what hides. Mobile is specified per section, not after desktop ships.

**1.7 Stack and verification.** Match the project's stack and reuse its primitives. Plan the proof: a passing build, a screenshot of
every section on a fresh tab at desktop and 390 px, scrubbed sections captured at several scroll points (pinned element's
`getBoundingClientRect().top` must read 0 mid-scroll), hover reveals triggered and checked, reduced motion forced on.

## 2. Confirm the spec
Show the spec and get one round of corrections; far cheaper than discovering them section by section. When the user has said to decide,
present the spec as decisions, not a menu, but still show it before building.

## 3. Generate assets
Make every asset named in 1.5 up front, so the build has real imagery, not placeholders.

## 4. Build every section
The entire page from the spec in one pass: every section, entrance, hover, color interaction and asset wired. Match the surrounding
code's idiom. Single-file pages go on the canvas (`canvas_show`); project pages are built and run locally.

## 5. Verify
Run the plan from 1.7 and read the screenshots: trust rendered pixels over memory. Fix anything choppy or misaligned before reporting.

## 6. Ship, remember, report
Ship the way the project ships (branch and PR, never straight to main). `mind_remember` the outcome. Report the finished page (sections,
motion, assets, URL), not a step recap.

## Technique library (proven mechanics)
- **Paintbrush reveal:** paint the front layer on a `<canvas>`, erase along the pointer with `globalCompositeOperation =
  'destination-out'` stamps for hard edges, and repaint the front at low alpha each frame so the stroke heals over about a second.
  DPR-aware, ResizeObserver-driven, listen to both `mousemove` and `pointermove`.
- **Dive into a node:** pin a section, scrub one timeline that scales full-bleed media into a focal point, resolves copy at the apex with a
  deliberate hold gap, then pulls back out. A radial readability scrim fades in only during the hold.
- **3D flip cards:** `transform-style: preserve-3d`, `backface-visibility: hidden`, rotate on hover plus tap-to-flip state for touch;
  crossfade under reduced motion.
- **Card-as-link primitive:** one card component that renders `<a>` when given a link and `<div>` otherwise, with a focus ring.
- **Flow in from outside:** set items offscreen with slight skew and rotation, stagger them to rest from the end with `power3.out`; clamp
  the travel to a fraction of viewport width.
- **Adaptive nav:** swap a dark logo for a light one and flip text color on a scrolled flag so the lockup stays legible over dark sections.
- **Handwriting is an image:** a signature or handwritten note is a keyed PNG, never a script font.

## Sizing and layout traps
- Size a `<canvas>` from `clientWidth`/`clientHeight`, not `getBoundingClientRect()`, which includes ancestor transforms and shrinks it.
- A base `relative` plus a passed `absolute inset-0` on the same element: `relative` wins in Tailwind and the element collapses.
- `overflow-x: hidden` kills `position: sticky`; pin with ScrollTrigger.

## The bar
Cinematic, not templated. Smooth, never twitchy. Brand-true color applied with intent. Real, art-directed imagery. The whole page in one
pass, mobile included, verified on screen.

## Anti-patterns
Building a hero then asking what is next; `scrub: true`; asking for images you could generate; reporting done without screenshots of
every section and mobile; an AI-approximated logo; mobile left unspecified.
