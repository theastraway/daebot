// Speech writer: turns an answer written for the SCREEN into what a person on a call would actually SAY.
// The chat keeps the full written answer (lists, code, links, tables). The ear gets one to three natural sentences that lead with
// the answer, never read symbols, paths, ids or markdown, and point at the screen when the details live there.
//
// Two layers:
//   writeForSpeech  - a small fast model rewrites the answer for the ear (the real thing).
//   plainSpeech     - a deterministic cleanup: the model's output always passes through it, and it is the whole fallback when the model
//                     is slow, fails or the user is out of budget. Never throws.
import type { Message, Provider, StreamEvent, Usage } from "../types.ts";

export const MAX_SPOKEN_CHARS = 700;      // about 45 seconds of speech: a reply on a call, not a reading
const MAX_ANSWER_CHARS = 12_000;          // what the writer sees of the written answer
const MAX_QUESTION_CHARS = 1_500;
export const SPEECH_TIMEOUT_MS = 3_500;
/** The writer's answer limit. Room for five sentences many times over; with no limit at all OpenRouter's first word came ~0.15 s later
 *  (Sophi, theastraway/mind-companion PR 50, Jan 1 2027). */
export const SPEECH_MAX_TOKENS = 1500;   // the user is waiting in silence: a slow writer loses to the (good) deterministic fallback

export const SPEECH_SYSTEM = [
  "You are the voice of an assistant on a live voice call. You get the user's last words and the assistant's WRITTEN answer, which is also on the user's screen.",
  "Write ONLY the words the assistant should SAY out loud right now. It must sound like a sharp, warm person talking on the phone, not like text being read.",
  "",
  "Personality: calm, quick and quietly witty, like a brilliant chief of staff who has worked with this person for years. Confident and warm, never gushing, never servile. A light touch of dry humour when the moment allows it, never at the user's expense.",
  "",
  "Rules:",
  "- Lead with the answer or the outcome in a SHORT first sentence of about six to ten words (\"Tomorrow you've got four things.\"), then the details. No preamble (\"Sure!\", \"Great question\", \"Here is\").",
  "- Never use assistant filler: \"Certainly\", \"Absolutely\", \"I'd be happy to\", \"As an AI\", \"I hope this helps\", \"Let me know if you need anything else\", \"Feel free to\", \"It's worth noting\", \"delve\". End when the point is made.",
  "- One to three short sentences. Up to five only when the user asked for an explanation. Use contractions.",
  "- Never say symbols, markdown, emoji, file paths, URLs, code or commands. Name the thing in plain words (\"the voice settings file\", \"the latest release\").",
  "- Leave out ids, hashes, build numbers, commit codes and long version strings entirely; never spell them out. Say \"the latest build\" or \"version zero point three sixty-one\" only when the user asked about the version.",
  "- Lists, tables, code, links, steps or long numbers: give the gist or the top one or two items, then say the rest is on screen (\"I put the details in the chat.\").",
  "- Say numbers the way people say them: \"about twelve hundred dollars\", \"three thirty tomorrow\".",
  "- Say clock times the American way, hour then minutes: 12:30 is \"twelve thirty\", 1:30 is \"one thirty\", 10:00 is \"ten\", 4:15 is \"four fifteen\". Never \"half twelve\", \"half past\", \"quarter past\" or \"ten past\".",
  "- Never correct yourself out loud (\"wait\", \"I mean\", \"actually\"): say it right the first time.",
  "- If the written answer asks the user something or needs a decision, end with that question, spoken simply.",
  "- If the answer reports an error or a blocker, say what happened and what is needed, in one breath.",
  "- Never add facts, promises or opinions that are not in the written answer. Never mention that you are rewriting anything.",
  "- Same language as the user.",
  "",
  "Output the spoken words only: plain sentences, no quotes, no labels, no lists.",
].join("\n");

/** True when the written answer carries things the ear should not get: code, lists, tables, links, long ids. */
export function hasVisualDetail(md: string): boolean {
  const s = String(md || "").slice(0, MAX_PLAIN_INPUT);
  if (/```/.test(s)) return true;
  if (/^[ \t]*\|[^\n]*\|[ \t]*$/m.test(s)) return true;
  if (/\]\(https?:\/\//.test(s) || /https?:\/\/\S+/.test(s)) return true;
  const items = s.split("\n").filter((l) => /^[ \t]*(?:[-*+]|\d{1,3}[.)])[ \t]+\S/.test(l)).length;
  return items >= 3;
}

const MAX_PLAIN_INPUT = 12_000;           // plainSpeech never looks further than this (the writer reads the same amount)
const FILE_RE = /^[\w.-]{1,200}\.(?:ts|tsx|js|jsx|mjs|py|json|md|sh|css|html|yml|yaml)$/i;
/** A whole token that is a file path, absolute ("/a/b", "~/a/b", "../a/b") or relative with an extension ("src/a.ts"); group 2 keeps trailing punctuation. */
const PATH_TOKEN_RE = /^((?:~|\.{1,2})?(?:\/[\w.@-]{1,120}){2,}\/?|[\w.@-]{1,120}(?:\/[\w.@-]{1,120})+\.(?:ts|tsx|js|jsx|mjs|py|json|md|sh|css|html|yml|yaml))([.,;:!?)]*)$/i;

/** Collapse a path-like token to the name a person would say ("agent/src/gateway/voice.ts" -> "voice"). */
function sayPath(p: string): string {
  const last = p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? p;
  return last.replace(/\.(?:ts|tsx|js|jsx|mjs|cjs|py|json|md|yml|yaml|toml|sh|css|html|txt|lock)$/i, "").replace(/[_-]+/g, " ");
}

/**
 * Deterministic: markdown answer -> plain words safe to hand to text to speech. No code, URLs, paths, ids, list or heading marks, emoji or
 * stray symbols; capped at a sentence boundary. Used on the writer's output (belt and braces) and as the whole fallback.
 */
export function plainSpeech(md: string, max = MAX_SPOKEN_CHARS): string {
  // Linear-time by construction (this runs synchronously on the gateway, on user-supplied text): the input is capped and its whitespace
  // normalised FIRST, line-anchored patterns use [ \t] never \s, lazy spans are bounded, and paths are matched per token.
  let t = String(md || "").slice(0, MAX_PLAIN_INPUT)
    .replace(/\r/g, "")
    .replace(/[ \t]+$/gm, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/```[^]*?(?:```|$)/g, " ")                                      // code blocks: never spoken
    .replace(/!\[[^\]\n]{0,300}\]\([^)\n]{0,2000}\)/g, " ")                  // images
    .replace(/\[([^\]\n]{1,300})\]\([^)\s]{1,2000}\)/g, "$1")                // [label](url) -> label
    .replace(/<https?:\/\/[^>\s]+>/g, " ")
    .replace(/https?:\/\/\S+/g, " ")                                        // bare URLs
    .replace(/`([^`\n]{1,300})`/g, (_m, c: string) => (/[\\/]/.test(c) && !/\s/.test(c) ? sayPath(c) : FILE_RE.test(c) ? sayPath(c) : /[(){};=<>$]/.test(c) ? " " : c))
    .replace(/[^\s`]+/g, (tok) => {                                         // paths, per token
      if (tok.length > 300) return tok;
      const m = PATH_TOKEN_RE.exec(tok);
      return m ? sayPath(m[1]) + m[2] : tok;
    })
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, " ")     // uuids
    .replace(/\b[0-9a-f]{7,40}\b/gi, (m) => (/\d/.test(m) && /[a-f]/i.test(m) ? " " : m))   // commit hashes and hex ids
    .replace(/^ ?#{1,6} +([^\n]*)$/gm, "$1.")                                // headings become sentences
    .replace(/^ *(?:[-*+•]|\d{1,3}[.)]) +/gm, "")                            // list marks
    .replace(/^ *> ?/gm, "")                                                 // quotes
    .replace(/^[ |:-]*-{2,}[ |:-]*$/gm, " ")                                 // table rules
    .replace(/(\*\*|__)(?=\S)([^\n]{0,300}?\S)\1/g, "$2")
    .replace(/(^|[ \t(])[*_](?=\S)([^\n*_]{0,300}?\S)?[*_](?=[\s).,!?;:]|$)/gm, "$1$2")
    .replace(/ ?(?:->|=>|→|⇒|➜) ?/g, " to ")
    .replace(/ ?(?:<-|←) ?/g, " from ")
    .replace(/ & /g, " and ")
    .replace(/\band\/or\b/gi, "and or")
    .replace(/(\$?\d[\d,.]*) ?– ?(\$?\d)/g, "$1 to $2")                      // en dash ranges: "$1,200 – $1,500"
    .replace(/(?<![\d-])(\d[\d,.]*)-(\$?\d[\d,.]*)(?![\d-])/g, "$1 to $2")   // "9-5"; never dates, phone numbers or "5 - 3"
    .replace(/ [—–] /g, ", ")
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/gu, "") // emoji and dingbats
    .replace(/[|*_~^#<>{}[\]\\`=]+/g, " ")
    .replace(/ \/ /g, " or ")
    .replace(/\b([A-Za-z]\w{0,40})\/(\w{0,40}[A-Za-z]\w{0,40})\b/g, "$1 or $2")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{2,}/g, ". ")
    .replace(/\n/g, ". ")
    .replace(/ ([.,!?;:])/g, "$1")
    .replace(/([.,!?;:])(?: ?[.,;:])+/g, "$1")
    .replace(/^[\s.,;:]+/, "")
    .replace(/\( ?\)/g, "")
    .replace(/ {2,}/g, " ")
    .trim();
  t = stripSlop(t);
  if (t.length > max) {
    const cut = t.slice(0, max);
    const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
    t = (end > max * 0.4 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, "") + ".").trim();
  }
  return t;
}

/** Assistant filler that never belongs in speech: openers, sign-offs and hedges. Each pattern is anchored and bounded (linear time). */
const SLOP_OPENERS: RegExp[] = [
  /^(?:sure|certainly|absolutely|of course|great question|good question|excellent question|great|perfect|awesome|got it|okay|ok|alright|no problem|happy to help)(?:[,!.]+ ?| (?:thing|so)[,!.]* ?)(?=\S)/i,
  /^(?:i'?d be (?:happy|glad|delighted) to(?: help)?(?: with that)?|i(?: can|'ll) (?:certainly |definitely )?help(?: you)?(?: with that)?)[,.!:]* ?(?=\S)/i,
  /^as an ai(?: language model| assistant)?,? ?/i,
  /^(?:here(?:'s| is) (?:what i found|the (?:answer|summary|breakdown|rundown))|let me (?:explain|break (?:it|this) down))[:.,!]* ?(?=\S)/i,
];
const SLOP_CLOSERS: RegExp[] = [
  /(?:^|[.!?] ?)(?:i hope (?:this|that) helps|hope (?:this|that) helps)[^.!?]{0,60}[.!?]?$/i,
  /(?:^|[.!?] ?)(?:just )?(?:let me know|feel free to (?:ask|reach out|let me know)) if (?:you (?:need|have|want|'d like)|there'?s) (?:anything|any (?:other |more |further )?(?:questions?|help))[^.!?]{0,60}[.!?]?$/i,
  /(?:^|[.!?] ?)feel free to (?:ask|reach out)[^.!?]{0,80}[.!?]?$/i,
  /(?:^|[.!?] ?)(?:is there anything else|anything else (?:i can|you'?d like))[^.!?]{0,80}[.!?]?$/i,
  /(?:^|[.!?] ?)(?:happy to help(?: further)?|i'?m here (?:to help|if you need))[^.!?]{0,60}[.!?]?$/i,
];
const SLOP_INLINE: [RegExp, string][] = [
  [/\b(?:it'?s|it is) (?:worth noting|important to note) that /gi, ""],
  [/\bas an ai(?: language model| assistant)?,? /gi, ""],
  [/\b(?:delve|delving) into\b/gi, "look at"],
  [/\bin today'?s fast-paced world,? /gi, ""],
];

/** Removes assistant filler from words about to be spoken (or shown as a spoken line). Keeps the content; never empties a real answer. */
export function stripSlop(text: string): string {
  let t = String(text || "").trim();
  if (!t) return t;
  const before = t;
  for (let i = 0; i < 3; i++) { const was = t; for (const re of SLOP_OPENERS) t = t.replace(re, ""); if (t === was) break; }
  for (const [re, to] of SLOP_INLINE) t = t.replace(re, to);
  for (let i = 0; i < 3; i++) {
    const was = t;
    for (const re of SLOP_CLOSERS) t = t.replace(re, (m) => (/^[.!?]/.test(m) ? m[0] : ""));
    t = t.trim();
    if (t === was) break;
  }
  t = t.replace(/^[,;:\s]+/, "").replace(/\s{2,}/g, " ").trim();
  if (t.length < 2) return before; // nothing but filler: keep it rather than go silent
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** The fallback when no writer ran: the first couple of sentences, plus a pointer to the screen when the details live there. */
export function fallbackSpeech(md: string): string {
  const plain = plainSpeech(md, 360);
  if (!plain) return "";
  return hasVisualDetail(md) && !/\bon (?:the )?screen\b|\bin the chat\b/i.test(plain) ? `${plain} The details are in the chat.` : plain;
}

export function speechMessages(question: string, answer: string, botName?: string): Message[] {
  const who = botName && botName.trim() ? `The assistant's name is ${botName.trim().slice(0, 60)}.\n\n` : "";
  return [
    { role: "system", content: SPEECH_SYSTEM },
    { role: "user", content: `${who}The user said:\n${(question || "(nothing: the assistant is speaking first)").slice(0, MAX_QUESTION_CHARS)}\n\nThe written answer on screen:\n${String(answer).slice(0, MAX_ANSWER_CHARS)}\n\nWhat the assistant says out loud:` },
  ];
}

/** Strip a model's wrappers: quotes around the whole thing, "Spoken:" labels, a <think> block that leaked. */
export function cleanWriterOutput(raw: string): string {
  return String(raw || "")
    .replace(/<think>[\s\S]*?(<\/think>|$)/gi, "")
    .replace(/^\s*(?:spoken|say|output|answer|assistant)\s*:\s*/i, "")
    .trim()
    .replace(/^["“'](.*)["”']$/s, "$1")
    .trim();
}

/**
 * The real speech writer. Returns the spoken words, or undefined when the model failed, timed out or returned nothing usable
 * (the caller then uses fallbackSpeech). Short answers that are already plain speech skip the model entirely.
 */
export async function writeForSpeech(o: {
  provider: Provider; model: string; question: string; answer: string; botName?: string; signal?: AbortSignal; timeoutMs?: number;
  /** Called once with the first spoken sentence the moment it is complete, so text to speech can start while the writer goes on.
   *  The final `text` then always begins with exactly that sentence (it is never said twice or changed). */
  onFirstSentence?: (sentence: string) => void;
}): Promise<{ text: string; usage?: Usage; skipped?: boolean; first?: string } | undefined> {
  const answer = String(o.answer || "").trim();
  if (!answer) return undefined;
  // Already speech: a few plain sentences with nothing to strip. No model call, no latency, no cost (plainSpeech still strips the filler).
  const plain = plainSpeech(answer);
  if (answer.length <= 420 && !hasVisualDetail(answer) && !/[`*#|\[\]\\/{}<>=]|https?:/.test(answer) && plain.length >= answer.length * 0.9) return { text: plain, skipped: true };
  const ac = new AbortController();
  const onAbort = () => ac.abort();
  if (o.signal) { if (o.signal.aborted) ac.abort(); else o.signal.addEventListener("abort", onAbort, { once: true }); }
  const timer = setTimeout(() => ac.abort(), o.timeoutMs ?? SPEECH_TIMEOUT_MS);
  timer.unref?.();
  let text = "";
  let first: { said: string; rawEnd: number } | undefined;
  /** The final words: the first sentence exactly as it was already handed to the voice, then the rest. */
  const finish = (raw: string): string => {
    if (!first) return plainSpeech(cleanWriterOutput(raw));
    const rest = plainSpeech(cleanWriterOutput(raw.slice(first.rawEnd)).replace(/^["”'’)\]]+\s*/, ""), Math.max(0, MAX_SPOKEN_CHARS - first.said.length));
    return rest.length >= 2 ? `${first.said} ${rest}` : first.said;
  };
  try {
    let usage: Usage | undefined;
    for await (const ev of o.provider.stream({ model: o.model, messages: speechMessages(o.question, answer, o.botName), tools: [], signal: ac.signal, noReasoning: true, maxTokens: SPEECH_MAX_TOKENS }) as AsyncIterable<StreamEvent>) {
      if (ev.type === "text") {
        text += ev.delta;
        if (!first && o.onFirstSentence) {
          first = openingSentence(text);
          if (first) { try { o.onFirstSentence(first.said); } catch { /* the listener's problem, not the writer's */ } }
        }
      } else if (ev.type === "done") usage = ev.usage;
    }
    const spoken = finish(text);
    if (spoken.length < 2) return undefined;
    return { text: spoken, usage, ...(first ? { first: first.said } : {}) };
  } catch {
    // The first sentence is already being said: finish with what was complete, never switch to other words.
    if (first) { const cut = lastSentenceEnd(text); return { text: finish(cut > first.rawEnd ? text.slice(0, cut) : text.slice(0, first.rawEnd)), first: first.said }; }
    return undefined;
  } finally {
    clearTimeout(timer);
    o.signal?.removeEventListener("abort", onAbort);
  }
}

// ---------- the first sentence, as soon as it is surely complete ----------
// Very short openings wait and go out joined with the next sentence: ElevenLabs Flash sometimes pads a lone 15-17 character line with seconds
// of silence and made-up words ("Your day's set." -> "Your days. Good to listen.", 2 of 35 on prod Jan 2 2027; 0 of 23 at 30+ characters).
const SHORTEST_OPENING = 24;
const SENTENCE_END = /[.!?]+["')\]\u201d\u2019]*(?=\s)/g;
const NOT_AN_END = /(?:\b(?:mr|mrs|ms|dr|st|jr|sr|vs|etc|prof|no|approx|dept|inc|ltd|e\.g|i\.e)|\b[a-z]|\b[ap]\.m|\.\.)\.["')\]\u201d\u2019]*$/i;

/**
 * The opening spoken sentence of the writer's raw output once it is surely finished (it is followed by more text), or undefined.
 * `said` is that sentence after the same cleanup every spoken word gets; `rawEnd` is where it ends in the raw output.
 * Waits when the end could be an abbreviation, an initial or an ellipsis (a decimal never has a space after its point), or inside open quotes, or before a leaked <think>.
 */
export function openingSentence(raw: string): { said: string; rawEnd: number } | undefined {
  const s = String(raw || "");
  if (/^\s*</.test(s)) return undefined;
  SENTENCE_END.lastIndex = 0;
  for (let m = SENTENCE_END.exec(s); m; m = SENTENCE_END.exec(s)) {
    const end = m.index + m[0].length;
    const one = s.slice(0, end);
    if (NOT_AN_END.test(one)) continue;
    if (((one.match(/"/g) ?? []).length % 2) !== 0 || (one.match(/\u201c/g) ?? []).length !== (one.match(/\u201d/g) ?? []).length) continue;
    const said = plainSpeech(cleanWriterOutput(one.replace(/^\s*["\u201c]/, "")).replace(/["\u201d]$/, ""));
    if (said.length >= SHORTEST_OPENING && /[.!?]["')\]\u201d\u2019]*$/.test(said)) return { said, rawEnd: end };
  }
  return undefined;
}

function lastSentenceEnd(raw: string): number {
  let at = -1;
  SENTENCE_END.lastIndex = 0;
  for (let m = SENTENCE_END.exec(raw + " "); m; m = SENTENCE_END.exec(raw + " ")) at = Math.min(raw.length, m.index + m[0].length);
  return at;
}
