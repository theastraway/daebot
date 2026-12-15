/**
 * Dec 15 2026 (16:00 ET cycle): when a turn runs out of rewrites, the kernel's receipt gate ships the reply with "(I couldn't confirm this)"
 * after each sentence it could not tie to a source (kernel/receipt.ts markUnconfirmed). In a chat that is right. In an autopilot deliverable
 * the mark landed INSIDE copy written for other people: a LinkedIn post and an X post queued for the owner (Wick & Edge), outreach emails,
 * and EarthMind's KPI card 990a3d4d, which the grader then held at 5.5/10 for 20+ "placeholders" its author never wrote.
 * The autopilot lifts the marks out of the copy and keeps what they say: the marked sentences go to the grader, which checks them first, and
 * into the Why of an approval, where the owner reads them.
 */
import { UNCONFIRMED_LEAD, UNCONFIRMED_MARK } from "../kernel/receipt.ts";

export interface Lifted { text: string; claims: string[] }

/** The text without the receipt gate's marks, and each sentence (or table row) that carried one. */
export function liftUnconfirmed(text: string): Lifted {
  const src = String(text ?? "");
  if (!src.includes(UNCONFIRMED_MARK) && !src.includes(UNCONFIRMED_LEAD)) return { text: src, claims: [] };
  const claims: string[] = [];
  const add = (s: string): void => {
    const c = s.replace(/^[\s>*#|-]+|[\s|]+$/g, "").slice(0, 240);
    if (c.length >= 3 && !claims.includes(c)) claims.push(c);
  };
  const lines: string[] = [];
  for (const raw of src.split("\n")) {
    const line = raw.split(UNCONFIRMED_LEAD).join("");
    if (line !== raw && !line.trim()) continue;                      // the lead stood on a line of its own
    if (!line.includes(UNCONFIRMED_MARK)) { lines.push(line); continue; }
    const parts = line.split(UNCONFIRMED_MARK);
    // Each part but the last ends with a marked sentence: the text after the last sentence end before the mark.
    for (const p of parts.slice(0, -1)) add(/^\s*\|/.test(line) ? p : p.split(/(?<=[.!?])\s+/).filter((x) => x.trim()).pop() ?? p);
    lines.push(parts.map((p, n) => (n < parts.length - 1 ? p.replace(/\s+$/, "") : p)).join(""));
  }
  return { text: lines.join("\n"), claims };
}

/** The line an approval's Why carries about its draft. Empty when nothing was marked. */
export function unconfirmedNote(claims: string[]): string {
  if (!claims.length) return "";
  const shown = claims.slice(0, 2).map((c) => `"${c.slice(0, 90)}"`).join("; ");
  return `NOT CONFIRMED against a source, check before approving: ${shown}${claims.length > 2 ? ` and ${claims.length - 2} more` : ""}.`;
}

/** The grader's list of marked sentences. Empty when there are none. */
export function unconfirmedSection(claims: string[]): string {
  if (!claims.length) return "";
  return [
    "SENTENCES TO CHECK FIRST. The author's runtime could not tie these to a source in the author's own turn. That is not a verdict: check each important one yourself as the rubric says. One you confirm is fine, one you find wrong is an error, one you can neither confirm nor refute is unverified.",
    ...claims.slice(0, 15).map((c) => `- ${c.replace(/```/g, "'''")}`),
    claims.length > 15 ? `[... ${claims.length - 15} more]` : "",
  ].filter(Boolean).join("\n");
}
