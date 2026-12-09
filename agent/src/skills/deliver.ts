// Deliverable skills (frontmatter `output: canvas`): a proposal, report, deck, dashboard, landing page, web app or one-pager is SHOWN on
// the Workspace canvas (canvas_show), never pasted into the chat. Two layers make that reliable on every model:
//  1. the skill text in play carries one delivery line (deliveryLine), worded for whether this session has canvas_show at all;
//  2. the loop's last-chance check (canvasDue): a final draft that is clearly the deliverable itself, on a turn where such a skill is in
//     play, canvas_show is offered and was not called, is retracted once and the model is told to put it on the canvas.
// Found Dec 4 2026: on hosted Daebot (deepseek-v4-flash) proposal-writer answered with the whole proposal in chat. Root cause one: the
// hosted allowlist (hosted.ts) did not list canvas_show, so the gate refused the call and the model fell back to pasting. Root cause two:
// a fast model sometimes skips the tool even when it has it.

/** What canvasDue needs to know about a skill (SkillFile and SkillRef both fit). */
export interface DeliverableRef { name: string; output?: "canvas" }

/** The line appended to an output:canvas skill's text on the turns it is in play. */
export function deliveryLine(hasCanvas: boolean): string {
  return hasCanvas
    ? "Delivery: the finished result goes on the canvas with canvas_show (a complete html page, a stable id, the same id for revisions). The chat gets one or two lines: what is on the canvas and the one thing to check. Never paste the document into the chat."
    : "Delivery: this session has no canvas. Give the finished result in the chat as clean markdown (headings, tables), then one line on what to check.";
}

/** Told to the model when its final draft was the deliverable itself. The user saw none of it (the draft was retracted). */
export const CANVAS_NUDGE = "[canvas] Your draft was the deliverable itself, so it was taken back: the user saw NONE of it. Call canvas_show now with ALL of that content as a complete, polished html page (kind html, a stable id; nothing dropped, same sections, same numbers). Then reply in one or two lines: what is on the canvas and the one thing the user should check. Do not paste the document into the chat again.";

/** Told to the model after the runtime itself put its draft on the canvas (the draft was the deliverable). */
export const CANVAS_PLACED_NUDGE = "[canvas] Your draft was the deliverable itself, so it is now on the canvas beside the chat, exactly as you wrote it; the chat copy was taken back. Do not call canvas_show for it again. Reply in one or two natural lines only: what is on the canvas and the one thing the user should check.";

/** A short canvas title from a document: its first heading, else its first line. */
export function docTitle(doc: string): string {
  const h = doc.match(/^\s{0,3}#{1,3}\s+(.+)$/m)?.[1] ?? doc.match(/<h1[^>]*>([^<]+)</i)?.[1] ?? doc.split("\n").find((l) => l.trim())?.replace(/[#*_`>]/g, "") ?? "Document";
  const t = h.trim().replace(/\s+/g, " ");
  return (t.length > 60 ? t.slice(0, 59) + "…" : t) || "Document";
}

/** Told to the model when it put the deliverable on the canvas AND pasted it into the chat too. The user saw none of the pasted copy. */
export const CANVAS_TRIM_NUDGE = "[canvas] The document is already on the canvas, but your reply pasted it into the chat again, so that reply was taken back: the user saw NONE of it. Do not call canvas_show again. Reply in one or two lines only: what is on the canvas and the one thing the user should check.";

/** A draft that reads as a document rather than a chat reply: long, with headings or a table. */
export function looksLikeDocument(draft: string): boolean {
  const t = String(draft ?? "").trim();
  if (t.length < 1_200) return false;
  const headings = (t.match(/^(?:#{1,4} \S|\*\*[^*\n]{3,80}\*\*\s*$)/gm) ?? []).length;
  const table = /^\s*\|?\s*:?-{3,}:?\s*\|/m.test(t);
  const sections = (t.match(/^\s*(?:---|___)\s*$/gm) ?? []).length;
  return t.length >= 3_000 || headings >= 3 || table || (headings >= 2 && sections >= 1);
}

/**
 * True when the loop should move this final draft to the canvas: a deliverable skill is in play this turn, canvas_show is offered,
 * the model did not call it this turn, and the draft is the document itself.
 */
export function canvasDue(o: { skills: readonly DeliverableRef[] | undefined; active: ReadonlySet<string> | undefined; offered: ReadonlySet<string>; calledThisTurn: readonly string[]; draft: string }): boolean {
  if (!o.skills?.length || !o.active?.size || !o.offered.has("canvas_show")) return false;
  if (o.calledThisTurn.includes("canvas_show")) return false;
  if (!o.skills.some((s) => s.output === "canvas" && o.active!.has(s.name))) return false;
  return looksLikeDocument(o.draft);
}

/**
 * True when the model already showed the deliverable with canvas_show this turn and its final draft pastes the document into the chat
 * anyway (seen on the sandbox Dec 5 2026, deepseek-v4-flash: the proposal was on the canvas and in full in the chat). The draft is retracted
 * once and the model answers in one or two lines.
 */
export function canvasTrimDue(o: { skills: readonly DeliverableRef[] | undefined; active: ReadonlySet<string> | undefined; offered: ReadonlySet<string>; calledThisTurn: readonly string[]; draft: string }): boolean {
  if (!o.skills?.length || !o.active?.size || !o.offered.has("canvas_show")) return false;
  if (!o.calledThisTurn.includes("canvas_show")) return false;
  if (!o.skills.some((s) => s.output === "canvas" && o.active!.has(s.name))) return false;
  return looksLikeDocument(o.draft);
}
