---
name: remotion-best-practices
description: Make videos in code with Remotion (React). Project setup, frame-driven animation, sequencing, transitions, media, fonts, captions, parameters and rendering, with the rules that keep renders correct.
group: remotion-best-practices
triggers: \b(?:remotion|video (?:in|with|from) (?:react|code)|react video|programmatic video|code[- ]generated video|<composition>|usecurrentframe)\b
tools: bash, read_file, write_file, edit_file, view_photo
needs: bash
priority: 40
license: FSL-1.1-ALv2
source: Astra AI, own condensed notes on Remotion (remotion.dev docs); ported from Claude Code skill remotion-best-practices (Dec 2026)
---
# Remotion best practices

Remotion renders React components frame by frame into video. Everything on screen must be a pure function of the current frame, or the
render will not match the preview. Remotion has its own license (free for individuals and small companies, a company license above that):
mention it if the user is building for a larger business. Full reference: remotion.dev/docs.

## Setup
- New project in an empty folder: `npx create-video@latest --yes --blank --no-tailwind my-video`.
- Preview: `npx remotion studio`. Add official packages with `npx remotion add <package>` (it matches the Remotion version; use the project's
  package manager: npx, bunx, yarn or pnpm exec).
- Quick check of one frame: `npx remotion still <composition-id> --scale=0.25 --frame=30` (frame is zero-based; 30 = one second at 30 fps),
  then look at it with `view_photo`. Full render: `npx remotion render <composition-id> out/video.mp4`.

## Compositions
- `<Composition id component durationInFrames fps width height defaultProps />` in `src/Root.tsx`. `<Still>` for single images.
- `defaultProps` must be JSON-serializable. Type props with `type`, not `interface`, so `satisfies` checks them.
- Dynamic duration, size or props: `calculateMetadata` on the composition (for example, set `durationInFrames` from a video's length).
- Make a video parametrizable with a Zod schema (`schema={MySchema}`), install `zod` with the project's package manager.

## Animation (the core rules)
- Drive every animation from `useCurrentFrame()`. Think in seconds and multiply by `fps` from `useVideoConfig()`.
- **CSS transitions, CSS animations and Tailwind animation classes are forbidden**: they run on wall-clock time and render wrong.
- `interpolate(frame, [start, end], [from, to], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing })`. Values are not clamped by
  default; clamp almost always.
- Easing: `Easing.bezier(x1, y1, x2, y2)` matches CSS `cubic-bezier`. Useful curves: crisp entrance `(0.16, 1, 0.3, 1)`; editorial
  ease-in-out `(0.45, 0, 0.55, 1)`; playful overshoot `(0.34, 1.56, 0.64, 1)`, sparingly.
- Physical motion: `spring({ frame, fps, config: { damping: 200 } })` for no bounce; lower damping for bounce. `delay` offsets it.
- No `Math.random()`: use `random(seed)` from `remotion` so every render is identical.

## Timing and structure
- `<Sequence from={1 * fps} durationInFrames={2 * fps} premountFor={1 * fps}>` delays and limits a child; inside it,
  `useCurrentFrame()` starts at 0. Always premount sequences so media is loaded before it shows.
- Sequences wrap children in an absolute-fill element; pass `layout="none"` to opt out.
- `<Series>` plays items back to back; a negative `offset` on `<Series.Sequence>` overlaps them.
- Trim the start of an animation with a negative `from`; trim the end with `durationInFrames`; nest sequences to trim and delay.
- Transitions between scenes: `<TransitionSeries>` from `@remotion/transitions` with `fade()`, `slide()`, `wipe()` and
  `linearTiming`/`springTiming`. A transition shortens the total (both scenes play at once); an `<TransitionSeries.Overlay>` (such as a
  light leak from `@remotion/light-leaks`) does not. An overlay cannot sit next to a transition or another overlay.

## Media
- Files go in `public/` and are referenced with `staticFile("name.ext")`. Remote URLs work directly (CORS must allow them).
- Images: `<Img>` from `remotion` only, never `<img>`, Next `<Image>` or CSS `background-image` (they can render blank frames).
- Video and audio: `<Video>` and `<Audio>` from `@remotion/media`. `trimBefore`/`trimAfter` (frames) cut the source; wrap in a
  `<Sequence>` to delay; `volume` can be a number or a function of the frame for fades; `playbackRate` for speed; `loop` to repeat.
- GIFs: `<Gif>` from `@remotion/gif` (synchronized to the timeline). Lottie: `@remotion/lottie`. 3D: `@remotion/three` with
  React Three Fiber, animated from the frame, never from `useFrame`.
- Transparent output: render ProRes 4444 (`--codec=prores --prores-profile=4444`) or VP8/VP9 WebM with `--pixel-format=yuva420p`.
- Video length, size or decodability before use: read metadata (Remotion's media utilities or Mediabunny) inside `calculateMetadata`.

## Text and fonts
- Google Fonts: `loadFont()` from `@remotion/google-fonts/<Font>`; request only the weights and subsets you need.
- Local fonts: `@remotion/fonts` `loadFont({ family, url: staticFile(...) })`.
- Fit text to a box with `fitText`/`measureText` from `@remotion/layout-utils` (after the font is loaded) instead of guessing sizes.
- Typewriter and word-highlight effects: slice or style the string from the frame, not with CSS animation.

## Captions and audio work
- Captions: `@remotion/captions` (`Caption` type, `createTikTokStyleCaptions` for word-by-word pages). Import SRT with `parseSrt`.
  Transcribe locally with `@remotion/install-whisper-cpp` or a cloud speech-to-text service.
- Voiceover: generate per scene with a text-to-speech service, then size each scene from the audio length in `calculateMetadata`.
- Audio visualization: `@remotion/media-utils` (`useWindowedAudioData`, `visualizeAudio`) for spectrum bars and bass-reactive motion.
- FFmpeg (bundled via `npx remotion ffmpeg`) for trimming source files and silence detection (`silencedetect` after `loudnorm`).

## Charts and maps
- Charts: plain SVG or a chart library with its own animations turned off; animate values with `interpolate` per bar or point, staggered.
- Maps: Mapbox GL with `interactive: false`, camera moved from the frame; wait for tiles with `delayRender`/`continueRender`.

## Async work
Anything that loads before a frame can render (fetch, font, map tiles) uses `const h = delayRender()` and `continueRender(h)` when done;
add a timeout and a clear error so a render never hangs.

## Done means
The studio preview plays, a still at a key frame looks right, the final render exists, and the user has the file path and the render
command. Credit any third-party music, footage or fonts that need it.
