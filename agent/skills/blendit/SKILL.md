---
name: blendit
description: 3D previz and camera blockout for AI video. BlendIt is MIND's free open-source editor: transcript or video to beats, one shot per beat, storyboard, blockout MP4, per-beat HappyWan renders. Blender optional.
triggers: \b(?:blend ?it|previz|pre-viz|pre-visuali[sz]\w*|block-?outs?|camera blocking|camera plan(?:ning)?|shot sheet|key-?frame sheet|grey-?box (?:scene|blockout)|cut (?:it|this|the \w+) into beats|reference video for (?:happywan|seedance|wan))\b
tools: bash
needs: bash
priority: 40
license: FSL-1.1-ALv2
source: daebot (own text); BlendIt is Apache-2.0, github.com/theastraway/blendit
---
# BlendIt: plan every shot in 3D, then hand the video model a reference

BlendIt (https://github.com/theastraway/blendit, Apache-2.0, by MIND) turns a transcript, a script, a reference video or a one-line-per-shot story sheet into a grey-box 3D scene with real camera paths. It exports what a video model needs: a timed prompt, a shot sheet, a key-frame sheet, a storyboard and a blockout MP4 to use as Video1 for HappyWan (or Seedance). It runs on the user's machine at 127.0.0.1: no account, no cloud. Full guide: https://m-i-n-d.ai/#/prompts/blendit.

It needs a shell. Run every command with `bash` from the BlendIt checkout; start the editor (a long-lived server) with `process`.

## Install

Needs Node.js 20 or newer. Look for an existing checkout first (`~/code/blendit`, or ask MIND with `mind_query` where it lives). If there is none:

```
git clone https://github.com/theastraway/blendit.git && cd blendit && npm i
npm start            # builds the editor and starts the helper; open http://127.0.0.1:5830
```

`npm run dev` is the same with hot reload. The v0.1.0 zip on https://github.com/theastraway/blendit/releases is the editor and CLI only (no beats, re-edit, sims or edit stage); prefer `git clone`.

Optional tools, found automatically: FFmpeg (MP4 export, scene cuts; FFMPEG_PATH), Google Chrome or Chromium (headless renders from the CLI; CHROME_PATH), Blender 4+ (the .blend, sims, the edit stage; BLENDER_PATH; 5.2+ for the free add-on pack), faster-whisper or whisper.cpp (local transcription), a Kie.ai key (paid HappyWan only; KIE_API_KEY plus BLENDIT_SEND=1). Check what is installed (`which ffmpeg`, the Chrome app, `which blender`) and tell the user what that leaves them, instead of installing anything unasked.

## What works without Blender

Most of it. With only Node, Chrome and FFmpeg:
- the web editor: scene, 26 camera templates, 9 speed ramps, timeline, conflict, framing and pacing checks, grey/sketch/depth looks;
- beats from a transcript, script or video; the storyboard PNG; the key-frame and stills sheets;
- the blockout MP4 and one clip per beat;
- the timed prompt and the shot sheet;
- `render --real` (per-beat HappyWan edit through Kie) and `reedit --beat ... --no-edit`.

Needs Blender: `blender --blend` (the export .py is still written without it), sims baked into the .blend (sand, snow, jello, mud, water, fracture, cloth), `edit` (the Blender VSE cut of the real clips), `reedit --vse`, `addons install` / `addons check`, and `track --blend`. When Blender is missing, say so in one line and stay on the no-Blender path.

## The loop: beats, storyboard, render, HappyWan, edit

All commands are `node tools/blendit.mjs <command>` from the checkout.

1. **Beats.** `beats talk.srt --build projects/talk` (also .vtt, Whisper JSON, plain text, or a video file; `--video ref.mp4` snaps beats to its cuts; `--sheet base.sheet.json` keeps a scene's cast and props). One idea per beat, 1.6 to 7 s, each with an intent (hook, setup, explain, action, reveal, turn, question, payoff, cta) that picks the camera. Read the beat list back: no beat should break a sentence oddly. Fix an intent with `beat <project.json> --id b04 --intent reveal`, then `redesign <project.json>`.
2. **What happens.** `beat <project.json> --id b02 --what "the host leans in, the wall lights up"` for every beat. This goes into the prompt.
3. **Storyboard.** `render <project.json> --storyboard` (two stills per beat). Show it to the user (canvas or the file path). Do not render any video until they approve it. Record their changes with `beat --id bNN --note "..."`, approve with `--approve`.
4. **Blockout per beat.** `render <project.json> --beats` writes `beats/bNN.mp4` and joins them; re-runs render only the beats that changed.
5. **HappyWan per beat.** `render <project.json> --real` prints each beat's action and estimated credits and sends nothing. Sending is paid and needs the user's explicit yes: then `BLENDIT_SEND=1 node tools/blendit.mjs render <project.json> --real --yes --max-usd 5 --res 1080P`. One happywan/video-prime edit task per beat, the previous beat's last frame as Image1 for continuity, and an unchanged beat is never re-billed.
6. **Edit (Blender).** `edit projects/talk --music song.mp3 --bpm auto` builds edit.blend; `edit --pull` reads trims back; `edit --export` writes edit/final.mp4.
7. **Re-edit one beat.** `reedit projects/talk --beat b03 --note "tighter on her"` re-designs, re-renders, re-sends and swaps only that beat, with a sha256 report proving the rest are byte-identical. `reedit --undo` is free.

## From a story sheet

No transcript: write one line per shot (copy `examples/rooftop-runner.sheet.json`), then `build my.sheet.json`, `check <project.json>` (exit 1 on errors), `apply <project.json> --shot 2 --preset dive --subject car --speed hang-time`, `prompt <project.json>`, `render <project.json> --out x.mp4`, and `presets` for every template and speed ramp. `cost 15 --res 1080P --prime` estimates a HappyWan run. Units are metres and seconds; keep props life-size; keep cuts on beat boundaries (`check` flags any cut more than 0.15 s off a beat).

## Rules

- Nothing in BlendIt spends money except `render --real` and `reedit` with BLENDIT_SEND=1 and --yes. Show the cost and get the user's explicit yes before every paid send. Paid sends go at 1080P.
- Never print or paste the Kie key; the local helper reads it from KIE_API_KEY or the macOS Keychain (service blendit-kie).
- Lead with what the user can look at: the storyboard, the MP4, the prompt. Say which steps you skipped because a tool (Blender, Chrome, FFmpeg) is missing.
- Save the approved storyboard path, the timed prompt and the outcome to MIND with `mind_remember` (a private entry), so the next session can pick up the project.
