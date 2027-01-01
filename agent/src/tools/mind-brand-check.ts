// A page that carries MIND's logo must look like MIND. Checked before it is shown, because the model kept finding an old palette in a saved
// file and trusting it over the brand rules (Jan 1 2027: teal and coral page, white logo on a cream background, after "thats not mind branded").
const LOGO = /mind-wordmark\.png|logo-words\.png/i;
const WHITE_LOGO = /mind-wordmark\.png/i;
const RETIRED = /#(?:ff6b5c|ff7d70|19a7a3)\b/i;

function luminance(hex: string): number {
  const h = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join("") : hex.slice(1, 7);
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** The page's own background colour, when its CSS says one plainly (a hex, or a variable that holds a hex). */
function pageBackground(html: string): string | undefined {
  for (const rule of html.matchAll(/(?:^|[}\s,>])(?:body|html)\s*(?:,\s*(?:body|html)\s*)?\{([^}]*)\}/gi)) {
    const bg = /background(?:-color)?\s*:\s*([^;}]+)/i.exec(rule[1])?.[1];
    if (!bg) continue;
    const name = /var\((--[\w-]+)/.exec(bg)?.[1];
    const value = name ? new RegExp(`${name}\\s*:\\s*([^;}]+)`).exec(html)?.[1] ?? "" : bg;
    const hexes = value.match(/#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/gi);
    if (hexes?.length) return hexes[hexes.length - 1]; // the base colour comes last, after any gradients
  }
  return undefined;
}

/** What is wrong with a MIND page, as one instruction, or undefined when it is fine or carries no MIND logo. */
export function mindBrandProblem(html: string): string | undefined {
  const text = html.replace(/<!--[\s\S]*?-->|<(style|script)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
  const typed = /\bMiND\b/.test(text); // the logo drawn with letters
  const ours = LOGO.test(html) || typed || /\bMIND\b|m-i-n-d\.ai/.test(text);
  if (!ours) return undefined;
  if (RETIRED.test(html)) return "NOT SHOWN: this MIND page uses the retired coral and teal colours. An old file that lists them is out of date. MIND is near-black #0c0c0c with a faint red glow, cream #F8ECDC text, red #F43F3F leading and blue #397DA4 only supporting, heavy uppercase sans headlines with one red Playfair Display italic word. Rebuild the page that way and call canvas_show again.";
  if (typed) return "NOT SHOWN: the MIND logo is typed as letters. Use the real file as an <img>: https://www.m-i-n-d.ai/landing-v1/mind-wordmark.png on near-black, https://www.m-i-n-d.ai/logo-words.png on light. Then call canvas_show again.";
  if (!/brand (?:guide|book|kit)|style guide/i.test(text) && /#[0-9a-f]{6}\b|\bword-?mark\b|mind-wordmark|logo-words/i.test(text)) return "NOT SHOWN: the page tells its reader about its own colours or logo file. That note is for the user, not for the page: take it out and call canvas_show again.";
  if (/@media[^{]*prefers-color-scheme/i.test(html)) return "NOT SHOWN: a MIND page has one look and this one changes colours with the reader's light or dark setting, which hides the logo and text. Delete every prefers-color-scheme block, keep the one look, and call canvas_show again.";
  const images = html.match(/<img\b[^>]*>/gi) ?? [];
  const logos = images.filter((i) => LOGO.test(i));
  if (logos.some((i) => /filter\s*:/i.test(i))) return "NOT SHOWN: a CSS filter on the MIND logo removes its red accent. Use the file as it is and call canvas_show again.";
  // Only when the logo is the page's one picture: on a page with photos, the crop is most likely theirs.
  if (WHITE_LOGO.test(html) && logos.length === images.length && /object-fit\s*:\s*cover/i.test(html)) return "NOT SHOWN: object-fit: cover cuts letters off mind-wordmark.png, which has no margins. Give it a height and width: auto, remove object-fit, and call canvas_show again.";
  const bg = WHITE_LOGO.test(html) ? pageBackground(html) : undefined;
  if (bg && luminance(bg) > 0.5 && !/data-on-dark/i.test(html)) return `NOT SHOWN: mind-wordmark.png is the white logo and this page's background is light (${bg}), so the logo cannot be seen. Make the page near-black #0c0c0c (the MIND look), or use https://www.m-i-n-d.ai/logo-words.png on light. If the logo really sits on a dark band, put data-on-dark on its <img>. Then call canvas_show again.`;
  return undefined;
}
