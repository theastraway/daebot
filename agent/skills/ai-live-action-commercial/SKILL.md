---
name: ai-live-action-commercial
description: Live-action AI commercial with dialogue. Script and voice track first, locked character stills, keyframes with screen text, one clip per scene, QA, then a code-built final cut.
group: media-workflows
triggers: \b(?:(?:ai|live[- ]action|video|tv|social|vertical) (?:commercial|ad spot|ad)|commercial with (?:people|characters|actors|dialogue)|ad with (?:two |three )?(?:people|characters|actors) talking|skit ad|dialogue ad|talking ad|(?:make|shoot|build|fix|redo) (?:the |my |our |a |an )?(?:commercial|ad spot)|scene \d+ of the (?:ad|commercial))\b
tools: image_generate, video_generate, media_workflow, canvas_show, mind_query, mind_remember
needs: video_generate
priority: 43
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill ai-live-action-commercial (Dec 2026); lessons from a 21-version real production, plus public AI production course practice
---
# AI live-action commercial

For a short narrative ad with people (and maybe a mascot) who speak, a phone or product screen, and an end card. production-master covers
campaigns, packshots and fashion films in general; this skill is the dialogue-commercial pipeline on top of it. Load production-master too
for the anchor and keyframe details.

The economics in one line: stills are cheap, audio costs cents, video costs real money. Spend the effort on script, voice and stills, then
generate each scene's video once. Every expensive mistake in practice came from generating video before the audio, stills and screen text
were locked, then patching on top of the result.

## 0. Load context (free, never skip)
- `mind_query` the brand's positioning and approved lines, and any lessons from earlier ads ("commercial lessons", "failure patching").
  The user should never have to ask "are you using what we learned last time?".
- One ad at a time. No side quests while an ad is open.

## 1. Script and beat sheet
- Use the user's lines verbatim; fix punctuation only. They wrote the jokes.
- A shape that works: a fake over-eager "generic agent" ad (never a real vendor) does something absurd, a record scratch, the hero or mascot
  says "there's a better way", the product moment, the payoff, the end card.
- Scenes are 15 s or shorter, usually 4 to 6, about 40 s total.
- Every scene join has a designed angle change: zoom through the phone, a push-in with radial blur, or a cutaway to a close-up. Never put two
  generations in the same framing back to back; matching a framing across generations rarely holds.
- A continuous take the user likes stays one take; never chop it into cutaway dialogue.
- Each character enters and acts once. No repeated actions across clips.
- Every explanatory beat has a spoken line. Product claims must be things the product really does.
- Music is original; never a licensed song.
Gate: the user approves the script before anything is generated.

## 2. Audio master first
- One voice per character from a current top TTS model (the user's voice provider), same settings for every line. Cast with a human
  description ("a real 70-year-old Brooklyn man, warm, a little gravelly, unhurried, not a voice actor"), make 3 variants, pick one.
  Avoid a video model's native dialogue for multi-character ads: voices drift between scenes.
- Join scene by scene into one master track. A voice coming out of a phone gets a light phone filter.
- Music runs the whole way: muffled under the fake ad, full at the drop with a bass hit, ducked under key lines.
- Transcribe the master with word timestamps. Every on-screen event (screen switch, confetti, glitch) lands on a word timestamp, never a guess.
Gate: the user approves the audio. Once approved it never changes.

## 3. Characters: stills only
- Lock each character with a reference sheet before any video. Pick the most photographic, natural version first, or the whole ad chases it.
- Identity crops contain only that person. A sliver of another character in a crop pulls them into the scene.
- A brand mascot comes from the real logo or a frame of the approved mascot from the last ad, passed as the main reference image. Never draw
  it from a prompt. Write one locked description line and reuse it in every prompt. Its expression stays calm until its first word.
- Eyes: "real human eyes at a normal relaxed size with natural catchlights and blinking, sharp from the first frame". On laughs or squints
  add "eyes stay open, never dark slits".
- One lighting spec for every shot.

## 4. Keyframes with screen text baked in
- Every phone or laptop screen is generated inside the shot. Never green screens, tracked overlays or re-lettering: they read as a rectangle
  floating on the phone.
- For every screen shot make its first and last keyframes with an image model that renders text well (`image_generate`, e.g. Nano Banana Pro
  or GPT Image). Spell the exact UI words; zoom to full size and check the small labels, where models garble.
- Before reusing a frame as input, blur away any title or caption area; titles go back on in the finish.
Gate: show every keyframe as one contact sheet (`canvas_show`). Nothing has been spent on video yet; any change here costs nothing.

## 5. Video: one generation per scene, cost first
- Price it before the first paid call (`media_workflow` action "plan", or seconds x the model's rate from its media-<model> card) and get a yes.
- Slice the audio per scene; each slice's length equals the scene's. Never send the whole track to a scene.
- Model by job (check the cards): first and last frame plus a driving voice for lip sync (Kling 3.0, Wan models with audio input); a
  talking-head line from a still plus audio (omnihuman-2.0); re-performing an existing rough take with references (wan-3.0, kling-4.0).
- Prompt template: roles ("Image1 is the grandfather... Audio1 is the exact soundtrack"), a full description of each character, beats by
  second range with the exact line and who speaks (the non-speaker's mouth stays closed), one camera rule ("one slow continuous move, no cuts,
  no jump zooms"), and the look ("photorealistic premium TV commercial, <location>, <one lighting spec>, 35mm, real skin texture... no captions
  or text anywhere except the phone screen, a real lit display inside the shot").
- New character or setup: a 5 s probe first, never a full exploratory scene.
- Two-pass flow: rough cut of every scene, QA, then fix only failing scenes. A text defect means fix the keyframes and regenerate that scene;
  a performance defect means re-perform that scene only. Never re-run the whole ad by default: each regeneration adds face drift.

## 6. QA every scene (free)
1. First, middle and last frame at full size: eyes, hands, screen text, mascot on model, no invented signs or apps.
2. Lip sync: only the speaker's mouth moves; the audio lines up with no offset.
3. Cuts: only the planned ones. No action or entrance happens twice; no morphs or invented UI.
If anything fails, regenerate that scene or its keyframes. Never paint, overlay, inpaint or composite on top of generated footage: drawn-on
mouths, tracked screens, face pastes and retimes all failed in practice and were thrown away.

## 7. Finish (no credits)
- Stitch scenes at their boundary times on the master audio; hold the last frame if a clip comes back short.
- Every audio hit gets a visual done in code (a record scratch gets a shake, squash and RGB split). Transitions are code on real frames:
  punch-in through the phone, radial-blur push, cutaway. Never fake a hit with a frozen frame.
- End card in code with the brand fonts and palette; keep the last live shot running under a dark tint.
- Upscale once, on the final locked cut only, never per version.

## 8. Deliver
- Show the cut and a preview in the chat. Log each version to MIND with `mind_remember`: "<Ad> - <what changed> - vN".
- Never post or schedule without the user's explicit go for that post. When they say go: re-encode 1080x1920, one caption per platform for
  approval, approved brand lines only.

## Budget for a 40 s, 6-scene ad
Stills nearly free; voices and music about $1; video one pass plus a retake on the two hardest scenes, roughly $5-10 on mid-price models;
one upscale. A one-shot ad should land around $10-15. Ads made by patching run four to six times that.
