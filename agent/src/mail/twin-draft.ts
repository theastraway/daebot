// One email, one draft. Before a new draft is saved, the mailbox is checked for one to the same person with the same subject: asked to
// change a draft, the model wrote the whole email again and left two (Jan 1 2027). Saving a second one on purpose takes `another: true`.
const flat = (s: unknown): string => String(s ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const clean = (s: unknown, n: number): string => String(s ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, n);

export async function twinDraft(list: (q: string) => Promise<unknown>, to: string[], subject: string): Promise<string | undefined> {
  if (!to.length || !subject.trim()) return undefined;
  let raw: unknown;
  try { raw = await list(subject.trim()); } catch { return undefined; } // the check never stands in the way of saving
  let j = raw as { drafts?: unknown } | undefined;
  if (typeof raw === "string") { try { j = JSON.parse(raw); } catch { return undefined; } }
  const rows = Array.isArray(j?.drafts) ? (j.drafts as Record<string, unknown>[]) : [];
  const same = rows.find((d) => flat(d.subject) === flat(subject) && to.every((a) => flat(JSON.stringify(d.to ?? "")).includes(flat(a))));
  if (!same) return undefined;
  return `NOT SAVED: the mailbox already has a draft to ${to.map((a) => clean(a, 80)).join(", ")} with the subject "${clean(subject, 160)}" (draft id ${clean(same.draft_id, 120)}). Saving again would leave two, and the user may have edited that one. Read it with mind_mail {"action":"drafts"}, then change it in place with mind_mail {"action":"edit_draft","draft":"${clean(same.draft_id, 120)}","edits":[{"find":"...","replace":"..."}]}. Only if the user wants a second, separate draft, call this again with another: true.`;
}
