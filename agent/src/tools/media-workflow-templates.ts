// Built-in media workflows: production pipelines the media-workflows skill offers and the user can run as they are, or copy, change and save.
// Each is a plain Workflow (tools/media-workflow-graph.ts). Models are chosen for value: the costly step (video) runs once, after a cheap
// still has been picked. Every template stays valid against the shipped catalog (test/tools/media-workflow.test.ts checks it).
import type { Workflow } from "./media-workflow-graph.ts";

export const TEMPLATES: Workflow[] = [
  {
    name: "product-ad",
    title: "Product ad",
    description: "Product photo -> clean packshot -> 3 scene composites -> you pick the hero still -> 5 s animated shot -> video upscale. Vertical 9:16.",
    inputs: [
      { name: "product_photo", type: "image", description: "A photo of the product (chat photo id or https link)" },
      { name: "product", type: "text", description: "What the product is, in a few words" },
      { name: "setting", type: "text", description: "Where the hero shot is set", default: "a sunlit marble kitchen counter with soft morning shadows" },
    ],
    nodes: [
      { id: "packshot", kind: "image", label: "clean packshot", model: "nano-banana-2.1", references: ["$product_photo"], prompt: "Clean commercial packshot of {{product}} exactly as in the reference photo: same shape, colors, label and text. Centered on a seamless light gray studio backdrop, softbox key light with a gentle rim light, crisp focus, no other objects.", params: { aspect_ratio: "1:1" } },
      { id: "scene", kind: "image", label: "scene composites", model: "nano-banana-2.1", n: 3, references: ["packshot"], prompt: "Place {{product}} from the reference, unchanged, in {{setting}}. Premium advertising photograph, product as the clear hero in the lower third, shallow depth of field, natural light that matches the scene, room at the top for a headline.", params: { aspect_ratio: "9:16" } },
      { id: "hero", kind: "pick", label: "pick the hero still", from: "scene", mode: "user" },
      { id: "animate", kind: "video", label: "animated hero shot", model: "kling-3.0", start: "hero", prompt: "Slow cinematic dolly in toward the product. Light shifts gently across the surface, a few dust motes drift in the sunlight. The product itself stays perfectly still and unchanged.", params: { duration: 5, aspect_ratio: "9:16" } },
      { id: "final", kind: "upscale", label: "sharpen for delivery", model: "topaz-video-upscale", from: "animate", params: { upscale_factor: "2" } },
    ],
  },
  {
    name: "social-short",
    title: "Social short (3 shots, one character)",
    description: "Character sheet -> 3 storyboard frames that reuse it -> 3 clips animated from those frames. Vertical 9:16 for Reels, TikTok and Shorts.",
    inputs: [
      { name: "character", type: "text", description: "Who the character is: age, look, wardrobe, one signature detail" },
      { name: "shot1", type: "text", description: "Shot 1: the hook (what happens in the first 2 seconds)" },
      { name: "shot2", type: "text", description: "Shot 2: the turn" },
      { name: "shot3", type: "text", description: "Shot 3: the payoff" },
      { name: "style", type: "text", description: "Look and grade", default: "natural light, handheld phone-camera realism, warm grade" },
    ],
    nodes: [
      { id: "sheet", kind: "image", label: "character sheet", model: "nano-banana-2.1", prompt: "Character reference sheet of {{character}}: front view, three-quarter view and side view on a plain white background, same outfit and hairstyle in every view, even studio light, full body.", params: { aspect_ratio: "16:9" } },
      { id: "frame1", kind: "image", label: "storyboard frame 1", model: "nano-banana-2.1", references: ["sheet"], prompt: "The same character as in the reference sheet (same face, hair and outfit). {{shot1}}. {{style}}. Vertical frame, subject in the upper two thirds.", params: { aspect_ratio: "9:16" } },
      { id: "frame2", kind: "image", label: "storyboard frame 2", model: "nano-banana-2.1", references: ["sheet"], prompt: "The same character as in the reference sheet (same face, hair and outfit). {{shot2}}. {{style}}. Vertical frame.", params: { aspect_ratio: "9:16" } },
      { id: "frame3", kind: "image", label: "storyboard frame 3", model: "nano-banana-2.1", references: ["sheet"], prompt: "The same character as in the reference sheet (same face, hair and outfit). {{shot3}}. {{style}}. Vertical frame.", params: { aspect_ratio: "9:16" } },
      { id: "clip1", kind: "video", label: "shot 1", model: "wan-3.0", start: "frame1", prompt: "{{shot1}}. Natural motion, handheld follow camera.", params: { duration: 5, aspect_ratio: "9:16", resolution: "720p" } },
      { id: "clip2", kind: "video", label: "shot 2", model: "wan-3.0", start: "frame2", prompt: "{{shot2}}. Natural motion, slow push in.", params: { duration: 5, aspect_ratio: "9:16", resolution: "720p" } },
      { id: "clip3", kind: "video", label: "shot 3", model: "wan-3.0", start: "frame3", prompt: "{{shot3}}. Natural motion, the camera settles on the character.", params: { duration: 5, aspect_ratio: "9:16", resolution: "720p" } },
    ],
  },
  {
    name: "brand-kit",
    title: "Brand kit",
    description: "3 logo concepts -> you pick one -> business card, storefront sign and social avatar mockups built on the chosen mark.",
    inputs: [
      { name: "brand", type: "text", description: "Brand name exactly as it should be spelled" },
      { name: "business", type: "text", description: "What the business does" },
      { name: "style", type: "text", description: "Visual direction", default: "modern, minimal, confident, two colors" },
    ],
    nodes: [
      { id: "logo", kind: "image", label: "logo concepts", model: "ideogram-v3", n: 3, prompt: "Logo for \"{{brand}}\", {{business}}. {{style}}. A simple memorable mark beside the wordmark \"{{brand}}\" spelled exactly, flat vector, solid colors, centered on a plain white background, no mockup.", params: { aspect_ratio: "1:1" } },
      { id: "mark", kind: "pick", label: "pick the logo", from: "logo", mode: "user" },
      { id: "card", kind: "image", label: "business card mockup", model: "nano-banana-2.1", references: ["mark"], prompt: "Photoreal mockup of a premium business card for {{brand}} using exactly the logo in the reference, unchanged. Card on a dark stone surface, soft side light, shallow depth of field.", params: { aspect_ratio: "4:3" } },
      { id: "sign", kind: "image", label: "storefront mockup", model: "nano-banana-2.1", references: ["mark"], prompt: "Photoreal storefront with a sign showing exactly the logo in the reference, unchanged, for {{business}}. Street level, golden hour, people passing slightly blurred.", params: { aspect_ratio: "16:9" } },
      { id: "avatar", kind: "image", label: "social avatar", model: "nano-banana-2.1", references: ["mark"], prompt: "Social media profile image: the mark from the reference logo, unchanged, centered in a circle-safe square on a solid brand-color background, generous padding, no wordmark.", params: { aspect_ratio: "1:1" } },
    ],
  },
  {
    name: "talking-avatar",
    title: "Talking avatar",
    description: "A portrait cleaned up as a studio headshot (identity kept) -> a talking avatar video driven by the voice track.",
    inputs: [
      { name: "portrait", type: "image", description: "A clear front-facing photo of the person (with their consent)" },
      { name: "voice", type: "audio", description: "The voice track as an https link (mp3 or wav)" },
      { name: "setting", type: "text", description: "Backdrop", default: "a softly blurred modern office" },
    ],
    nodes: [
      { id: "headshot", kind: "image", label: "studio headshot", model: "nano-banana-2.1", references: ["$portrait"], prompt: "Keep this person's face, identity, hair and expression exactly. Make it a professional chest-up headshot facing the camera, mouth relaxed and closed, in {{setting}}, soft key light, sharp eyes.", params: { aspect_ratio: "9:16" } },
      { id: "talk", kind: "video", label: "talking avatar", model: "omnihuman-2.0", start: "headshot", audio: "$voice", prompt: "The person speaks naturally to the camera with small head movements, natural blinks and relaxed hand-free posture.", params: { duration: 15 } },
    ],
  },
  {
    name: "thumbnail-set",
    title: "Thumbnail set",
    description: "4 YouTube thumbnail concepts with the headline set in the image -> you pick one -> 2x upscale for upload.",
    inputs: [
      { name: "topic", type: "text", description: "What the video is about" },
      { name: "headline", type: "text", description: "2 to 4 words to set in the thumbnail" },
      { name: "face", type: "image", description: "Optional: the creator's photo to put in it", required: false },
    ],
    nodes: [
      { id: "thumbs", kind: "image", label: "thumbnail concepts", model: "gpt-image-2.6", n: 4, references: ["$face"], prompt: "YouTube thumbnail about {{topic}}. Bold headline \"{{headline}}\" spelled exactly, huge heavy sans-serif with a dark outline, left third. One strong focal subject on the right (if a reference photo is given, that person with an expressive reaction, identity unchanged). High contrast, saturated colors, clean background, readable at small size.", params: { aspect_ratio: "16:9" } },
      { id: "best", kind: "pick", label: "pick the thumbnail", from: "thumbs", mode: "user" },
      { id: "final", kind: "upscale", label: "upscale for upload", model: "topaz-image-upscale", from: "best", params: { upscale_factor: "2" } },
    ],
  },
  {
    name: "ugc-ad",
    title: "UGC-style ad",
    description: "2 selfie-style creator stills holding the product -> you pick one -> an 8 s phone-style clip with the creator saying the line (native sound).",
    inputs: [
      { name: "product_photo", type: "image", description: "A photo of the product" },
      { name: "product", type: "text", description: "What the product is" },
      { name: "line", type: "text", description: "What the creator says (one short sentence)" },
      { name: "creator", type: "text", description: "Who the creator is", default: "a friendly woman in her late twenties in a casual sweater, in her bright apartment" },
    ],
    nodes: [
      { id: "still", kind: "image", label: "creator stills", model: "nano-banana-2.1", n: 2, references: ["$product_photo"], prompt: "Candid selfie-style phone photo of {{creator}} holding {{product}} (exactly the product in the reference, label readable) toward the camera, genuine smile, natural window light, slightly imperfect framing, no studio look.", params: { aspect_ratio: "9:16" } },
      { id: "pick_still", kind: "pick", label: "pick the creator still", from: "still", mode: "user" },
      { id: "clip", kind: "video", label: "UGC clip", model: "veo-3.1-fast", start: "pick_still", prompt: "Handheld selfie video. The creator looks into the phone camera, lifts the product slightly and says: \"{{line}}\" Natural room sound, no music.", params: { duration: 8, aspect_ratio: "9:16" } },
    ],
  },
  {
    name: "turntable",
    title: "Product or property turntable",
    description: "A clean three-quarter hero view -> the matching opposite view -> a slow orbit between them (first and last frame control).",
    inputs: [
      { name: "subject_photo", type: "image", description: "A photo of the product, room or building" },
      { name: "subject", type: "text", description: "What it is" },
    ],
    nodes: [
      { id: "front", kind: "image", label: "hero view", model: "nano-banana-2.1", references: ["$subject_photo"], prompt: "{{subject}} exactly as in the reference, seen from the front three-quarter angle, centered, even soft light, clean uncluttered surroundings.", params: { aspect_ratio: "16:9" } },
      { id: "back", kind: "image", label: "opposite view", model: "nano-banana-2.1", references: ["front"], prompt: "The same {{subject}} as the reference, unchanged in every detail, seen from the opposite three-quarter angle (rotated about 180 degrees), same light, same surroundings, same framing.", params: { aspect_ratio: "16:9" } },
      { id: "orbit", kind: "video", label: "orbit", model: "kling-3.0", start: "front", end: "back", prompt: "Smooth slow orbit of the camera around the subject at a constant height, steady speed, no cuts. The subject stays still and unchanged.", params: { duration: 5, aspect_ratio: "16:9" } },
    ],
  },
  {
    name: "lookbook",
    title: "Lookbook (one model, one garment, 5 looks)",
    description: "Garment photo -> studio packshot -> 3 face drafts, you pick -> full-body anchor -> 5 location plates -> 5 looks built from plate + packshot + body + face. 4:5.",
    inputs: [
      { name: "item_photo", type: "image", description: "A clear photo of the garment or product (chat photo id or https link)" },
      { name: "item", type: "text", description: "What it is: type, colour, fabric, fit" },
      { name: "model", type: "text", description: "Who models it: age, look, hair", default: "a man in his early thirties with short dark hair and light stubble" },
      { name: "place", type: "text", description: "Where the looks are set", default: "a sunlit Mediterranean hill town" },
      { name: "look", type: "text", description: "One fixed line of light, palette and lens used in every image", default: "warm late-afternoon light, soft shadows, sand and white palette, 50mm lens, fine film grain" },
    ],
    nodes: [
      { id: "packshot", kind: "image", label: "garment packshot", model: "nano-banana-pro", references: ["$item_photo"], prompt: "Professional e-commerce packshot of {{item}}. The garment must match the reference 1:1: shape, proportions, colour, fabric texture, stitching and any label or print exactly. Floating ghost-mannequin style, even softbox light at 5800K, seamless #f9f9f9 background with no vignette. Do not invent anything; no people, hands or props.", params: { aspect_ratio: "4:5", resolution: "2k" } },
      { id: "faces", kind: "image", label: "face anchor drafts", model: "nano-banana-2.1", n: 3, prompt: "Casting headshot of {{model}}. Straight-on, head straight, shoulders square, neutral expression, mouth relaxed and closed, eyes in the lens. Seamless light grey background, front flash, 85mm look, real skin with pores. Not glam, not retouched.", params: { aspect_ratio: "3:4" } },
      { id: "face", kind: "pick", label: "pick the face", from: "faces", mode: "user" },
      { id: "body", kind: "image", label: "full-body anchor", model: "nano-banana-pro", references: ["face"], prompt: "Image 1 is the absolute truth of identity: keep the face, jaw, nose, eyes, brows, lips, hair and every mark. Full-body casting image head to toe with a small margin, standing straight, arms by the sides, neutral expression, mouth closed. Plain fitted white T-shirt and neutral trousers. Seamless light grey background, even light at 5800K, 50mm, straight on.", params: { aspect_ratio: "3:4", resolution: "2k" } },
      { id: "plate1", kind: "image", label: "location plate 1", model: "nano-banana-2.1", prompt: "Empty location plate, no people: a whitewashed cobblestone alley with a bougainvillea wall, in {{place}}. {{look}}. Eye-level 35mm view with room for a standing figure in the middle third, real textures, no text or signage.", params: { aspect_ratio: "4:5" } },
      { id: "look1", kind: "image", label: "look 1", model: "nano-banana-pro", references: ["plate1", "packshot", "body", "face"], prompt: "Photoreal lookbook image built from four references. Image 1 is the location: keep its place, perspective and light direction and apply that light to the subject. Image 2 is the garment: {{item}}, worn exactly as shown, same colour, fabric, cut and details, zero deviation. Image 3 is the body: same proportions and build. Image 4 is the face: same identity, face, hair and skin. Ground the model in the scene, do not paste. Lookbook pose: easy contrapposto, garment fully visible, head to mid-calf. {{look}}.", params: { aspect_ratio: "4:5", resolution: "2k" } },
      { id: "plate2", kind: "image", label: "location plate 2", model: "nano-banana-2.1", prompt: "Empty location plate, no people: a cafe terrace with small round tables, in {{place}}. {{look}}. Eye-level 35mm view with room for a standing figure in the middle third, real textures, no text or signage.", params: { aspect_ratio: "4:5" } },
      { id: "look2", kind: "image", label: "look 2", model: "nano-banana-pro", references: ["plate2", "packshot", "body", "face"], prompt: "Photoreal lookbook image built from four references. Image 1 is the location: keep its place, perspective and light direction and apply that light to the subject. Image 2 is the garment: {{item}}, worn exactly as shown, same colour, fabric, cut and details, zero deviation. Image 3 is the body: same proportions and build. Image 4 is the face: same identity, face, hair and skin. Ground the model in the scene, do not paste. Lookbook pose: easy contrapposto, garment fully visible, head to mid-calf. {{look}}.", params: { aspect_ratio: "4:5", resolution: "2k" } },
      { id: "plate3", kind: "image", label: "location plate 3", model: "nano-banana-2.1", prompt: "Empty location plate, no people: a stone harbour wall above turquoise water, in {{place}}. {{look}}. Eye-level 35mm view with room for a standing figure in the middle third, real textures, no text or signage.", params: { aspect_ratio: "4:5" } },
      { id: "look3", kind: "image", label: "look 3", model: "nano-banana-pro", references: ["plate3", "packshot", "body", "face"], prompt: "Photoreal lookbook image built from four references. Image 1 is the location: keep its place, perspective and light direction and apply that light to the subject. Image 2 is the garment: {{item}}, worn exactly as shown, same colour, fabric, cut and details, zero deviation. Image 3 is the body: same proportions and build. Image 4 is the face: same identity, face, hair and skin. Ground the model in the scene, do not paste. Lookbook pose: easy contrapposto, garment fully visible, head to mid-calf. {{look}}.", params: { aspect_ratio: "4:5", resolution: "2k" } },
      { id: "plate4", kind: "image", label: "location plate 4", model: "nano-banana-2.1", prompt: "Empty location plate, no people: an arched doorway with terracotta pots, in {{place}}. {{look}}. Eye-level 35mm view with room for a standing figure in the middle third, real textures, no text or signage.", params: { aspect_ratio: "4:5" } },
      { id: "look4", kind: "image", label: "look 4", model: "nano-banana-pro", references: ["plate4", "packshot", "body", "face"], prompt: "Photoreal lookbook image built from four references. Image 1 is the location: keep its place, perspective and light direction and apply that light to the subject. Image 2 is the garment: {{item}}, worn exactly as shown, same colour, fabric, cut and details, zero deviation. Image 3 is the body: same proportions and build. Image 4 is the face: same identity, face, hair and skin. Ground the model in the scene, do not paste. Lookbook pose: easy contrapposto, garment fully visible, head to mid-calf. {{look}}.", params: { aspect_ratio: "4:5", resolution: "2k" } },
      { id: "plate5", kind: "image", label: "location plate 5", model: "nano-banana-2.1", prompt: "Empty location plate, no people: a rooftop terrace over terracotta roofs at golden hour, in {{place}}. {{look}}. Eye-level 35mm view with room for a standing figure in the middle third, real textures, no text or signage.", params: { aspect_ratio: "4:5" } },
      { id: "look5", kind: "image", label: "look 5", model: "nano-banana-pro", references: ["plate5", "packshot", "body", "face"], prompt: "Photoreal lookbook image built from four references. Image 1 is the location: keep its place, perspective and light direction and apply that light to the subject. Image 2 is the garment: {{item}}, worn exactly as shown, same colour, fabric, cut and details, zero deviation. Image 3 is the body: same proportions and build. Image 4 is the face: same identity, face, hair and skin. Ground the model in the scene, do not paste. Lookbook pose: easy contrapposto, garment fully visible, head to mid-calf. {{look}}.", params: { aspect_ratio: "4:5", resolution: "2k" } },
    ],
  },
  {
    name: "packshot-set",
    title: "Packshot set",
    description: "Product photo -> 3 studio stagings at 4k -> you pick -> 2x upscale. E-commerce ready, 1:1.",
    inputs: [
      { name: "product_photo", type: "image", description: "A clear photo of the product; several angles help" },
      { name: "product", type: "text", description: "What it is and its material, plus any label text exactly as printed" },
      { name: "staging", type: "text", description: "How it is staged", default: "straight-on hero, upright and centred, with a subtle grounding shadow" },
    ],
    nodes: [
      { id: "stagings", kind: "image", label: "studio stagings", model: "nano-banana-pro", n: 3, references: ["$product_photo"], prompt: "Strict e-commerce packshot of {{product}}: {{staging}}. Shape, proportions, material, colour and every printed word match the reference 1:1, same spelling and placement. 100mm macro look, large overhead silk with strip highlights on the edges, seamless #f9f9f9 background, no vignette or gradient. Do not invent anything; no hands, people, props or visible light sources.", params: { aspect_ratio: "1:1", resolution: "4k" } },
      { id: "best", kind: "pick", label: "pick the best", from: "stagings", mode: "user" },
      { id: "final", kind: "upscale", label: "upscale for the store", model: "topaz-image-upscale", from: "best", params: { upscale_factor: "2" } },
    ],
  },
  {
    name: "first-last-frame",
    title: "First and last frame",
    description: "Animate between two stills you already have: the clip starts on the first and lands exactly on the last.",
    inputs: [
      { name: "first", type: "image", description: "The opening frame" },
      { name: "last", type: "image", description: "The closing frame" },
      { name: "motion", type: "text", description: "What happens in between, and the camera move" },
    ],
    nodes: [
      { id: "transition", kind: "video", label: "transition", model: "kling-3.0", start: "$first", end: "$last", prompt: "{{motion}}", params: { duration: 5 } },
    ],
  },
];

export const templateNamed = (name: string): Workflow | undefined => TEMPLATES.find((t) => t.name === name);
