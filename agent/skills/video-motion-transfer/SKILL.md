---
name: video-motion-transfer
description: Re-perform a clip's motion. Put a real clip's body motion on a new character, outfit, setting or camera angle, using the clip as a motion reference or extracted pose and depth guides.
group: media-studio
triggers: \b(?:motion (?:capture|transfer|reference) (?:from|of|with)|mo-?cap (?:from|of)|gvhmr|extract (?:the |his |her |their )?(?:motion|moves|dance)|same (?:moves|motion|dance),? (?:but )?(?:a )?(?:new|different) (?:character|person|outfit|setting)|(?:retarget|reproduce|re-?perform) (?:this|the|my) (?:clip|video|dance)|video[- ]to[- ]video with (?:pose|depth)|pose (?:controlnet|guides?) (?:video|from)|re-?shoot (?:this|it) from (?:another|a different|a new) angle)\b
tools: video_generate, image_generate, bash, view_photo
needs: video_generate
priority: 46
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill video-motion-transfer (Dec 2026); extraction route uses the open-source GVHMR project (check its license before commercial use)
---
# Video motion transfer

The user has a real clip (their own footage, a webcam take, a licensed web clip) and wants an AI video where a new character does exactly
those moves, or the same performance from a camera angle that was never filmed, or mocap data from a plain video.

## Route 1: hosted, the clip is the motion reference (default)
- Models that take reference videos with roles (see media-wan-3.0 and media-kling-4.0 cards) can copy motion directly. Pass the clip in
  `video_urls` (or `source_videos` for an earlier job) and a reference image of the new character in `reference_photos`.
- Give each input its job in the prompt: "Video 1 is the motion reference only: copy the body movement, timing and camera. Image 1 is the
  character: keep face, hair and outfit from Image 1. Setting: a rooftop at dusk." Describe the new setting fully; the model invents it.
- Keep the clip short (3-15 s) and trimmed to the moves. A reference video raises the price: quote it and get a yes first.
- Check the first, middle and last frame: the pose should match the source beat for beat.

## Route 2: extract the motion (desktop with `bash` and a capable GPU)
For a new camera angle, exact control, or BVH/Blender data. The open-source GVHMR project reconstructs one person's 3D body motion (SMPL)
from monocular video in a gravity-aligned world. Set it up only if the user wants this route; it is a sizeable local install.
1. Trim the clip with ffmpeg to the moves (3-15 s, 30 fps).
2. Run GVHMR on it (static-camera mode by default; its visual-odometry mode only for handheld or panning footage).
3. Render guide videos from the 3D motion:
   - pose: an OpenPose-style skeleton on black, for pose-conditioned models and ControlNet graphs (frees body shape);
   - depth: body depth, near = white, for depth-conditioned models (also locks silhouette and proportions);
   - shaded: a plain gray body render, the cleanest input for restyle and character-swap tools;
   - an overlay of the skeleton on the source, for QA only; never feed it to a model.
4. Virtual cameras: because the motion is 3D, render from angles never filmed (wide, close, low, high, side, reverse, orbit, or relative to
   the subject's facing). A new angle shows only the body; describe the environment in the prompt.
5. Export BVH (24 joints, y-up) for Blender, Maya or Unreal if the user wants mocap.
6. Feed the guides: pose and/or depth as the control video for a pose- or depth-conditioned open model, or the shaded render as the
   reference video for a hosted model in Route 1. Match frame count and resolution to what the model expects.
Before sending anything out, look at the overlay and one frame of each guide (`view_photo` on extracted frames): the skeleton must sit on
the person.

## Getting a good capture
- Whole body in frame the whole time, feet included; one person; plain background helps.
- Steady camera; even light; fitted clothes (long coats hide the legs); avoid occlusion and very fast spins or flips (motion blur breaks pose).
- If the lens is known, give its focal length; it fixes depth and scale.

## Limits
- Body only: no fingers, face or props. Hands and face need separate tools (hand tracking, a phone face-capture app).
- One person per clip; feet can slide a little; large camera travel gives a less accurate world track.

## Rights
- Use only clips the user has the right to use: their own footage, licensed, or clearly permitted.
- Do not recreate an identifiable real person's face, likeness or voice without that person's consent.
- Only the guides and prompt go to a hosted model, and only when the user decides to.
