---
name: mind-street-film
description: Hip-hop street brand film. A Blender previz of locked-off sets, one 45 s HappyWan render, first+last-frame patch shots for anything that fails, and a crisp glowing tagline end card; the method behind MIND's approved street film.
group: media-workflows
triggers: \b(?:street (?:brand )?film|street (?:commercial|ad)|hip[- ]?hop (?:brand )?(?:film|video|commercial|ad)|music[- ]video (?:look|style) (?:ad|commercial|film)|lifestyle (?:brand )?(?:film|commercial)|brand film)\b
tools: bash, read_file, write_file, view_photo, video_generate, media_workflow, mind_query, mind_remember
needs: video_generate
priority: 42
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill mind-street-film (Dec 2026); the method of a 45 s 9:16 brand film approved at version 7
---
# Street brand film (the "Keeper" method)

A 45 s vertical (9:16) brand film in a high-end hip-hop music-video look. It is a brand piece, not a product explainer: keep it that way
unless the user asks for product. Use the blender skill for Blender, happy-wan for prompt wording, and mind-gt3-film for car-only films.

## 1. Concept
One masked man, the Keeper, moves through his city at night, and every room he walks into already belongs to the brand. The look comes
from "previsuals vs final render" reels, but only the final render goes out, never a split screen. The brand appears in every scene.

The approved scene order: a vault (brand neon, CRT, raven, a notebook snapping shut); he spray-paints the brand on his own garage
shutter; a tattoo parlour named for the brand, the brand mark tattooed on the back of his hand; a 24/7 deli with a Doberman and a
keychain; his garage with a matte-black race car in brand livery; livery detail cuts; a wheelspin exit through the tagged shutter; a
rooftop where the brand billboard switches on; the end card.

## 2. Rules (each came from a real note)
- **Never kick the dog.** He steps around it, crouches and gently scratches it; nobody touches it with a foot.
- **The tag is painted for real,** stroke by stroke where the nozzle lands. No letters appear by themselves, and it must not look generic.
- **The car skids out of HIS garage** through the tagged shutter, not out of a random street.
- **The tattoo is the brand mark** (passed as a reference image), not a detail of the logo.
- **Lettering is spelled exactly** (every sign, livery word and the wordmark), and no other brands or readable text appear.
- **Instrumental only:** boom-bap with diegetic sound effects underneath. No vocals, narration or captions.

## 3. Pipeline
1. **Previz:** headless Blender builds the locked-off sets at 24 fps (1080 frames) with rigged humans, using the 1-tree method: sparse
   stand-ins, detail only on singular objects. Render the 45 s previz; HappyWan's Video1 is a 3x speed-up of it (about 15 s), used
   for blocking and order only.
2. **Render:** HappyWan Standard, 1080P, 9:16, 45 s (about 2,400 credits at the time). Price it first (`media_workflow` action "plan")
   and run on the user's explicit yes; "send" means 1080P. References: Image1 the wordmark, Image2 the brand mark. The prompt has a
   global style block, one fixed character description repeated for the same man in every shot, timestamped beats, each reference's
   job named, exact lettering, one Sound line and negatives.
3. **Patch failures; don't re-render everything.** For a shot that comes out wrong, make a HappyWan first+last-frame clip (about 3 s,
   about 120 credits): the frame before the bad section and the frame after it. Splice it in retimed to the gap, keep the base audio
   continuous and mix in the patch's sound effects. The approved film fixed the spray tag this way: three letters already painted, he
   sprays the last one.
4. **End card:** the tagline under the logo card at about 41 s with a clean 0.6 s fade-in and no flicker. Set the tagline in a strong
   display face (Clash Display 600 worked) about as wide as the logo, crisp pure white with a TIGHT glow (a small blur at about 0.55 plus
   a wider one at about 0.45). The letters stay sharp. Rejected: a plain grey sans (too plain) and a heavy blurry neon glow with a
   flicker. Render 3-4 real fonts on the actual frame with `view_photo`, pick the best by eye, and never ship the first font tried.
5. **Delivery:** a new versioned filename every version, plus a 4.5 Mbps share copy. Show it in the chat; post only on the user's
   explicit yes.

## 4. Check before showing
Watch the full cut at full size: the same man in every shot, every sign spelled right, the dog untouched, the tag painted stroke by
stroke, the car leaving his garage, no stray marks carried over from earlier versions (the approved cut still had a small one on the
beanie, accepted by the owner).

## Keep it in MIND
`mind_query` the brand's film playbook first. After each round, `mind_remember` the final file, the prompt, the credits spent and every
note the user gave with the rule it teaches, so the next film starts from them.
