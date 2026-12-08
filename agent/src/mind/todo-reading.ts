// How a MIND to-do is judged: status, completed_at and completion_note first; `notes` only while the to-do is still open.
//
// Dec 8 2026 (AstraHQ card 154bf958 "Push server relay endpoint"): MIND's complete endpoint stores the closing note in
// completion_note and leaves the working `notes` in place, by design (other clients rely on it). The card was done with a 9.5/10
// grade and a completion note, but its notes still said "Not shipped yet: the revision could not be graded ...", and a reader that
// went by the notes scored it as held. Seven done cards across five companies carried notes like that.
//
// This module is the one place Daebot decides that. The mind_todos read tool passes every row through readableTodos, so a bot (the
// CEO, the scorecard, any agent) sees a done row's outcome first and its old working notes only as "notes_before_done". Nothing is
// written to MIND here and MIND's own fields are not changed.

type Row = Record<string, unknown>;

const OPEN = new Set(["open", "in_progress", "blocked", "todo", "backlog"]);
const DONE = new Set(["done", "completed", "complete", "dropped", "closed"]);

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** True when the to-do is finished: a done status, or a completed_at with no open status beside it. */
export function todoIsDone(row: Row): boolean {
  const st = text(row.status).toLowerCase();
  if (DONE.has(st)) return true;
  if (OPEN.has(st)) return false;
  return !!text(row.completed_at);
}

/** What the to-do says about itself right now: the completion note for a done one, the working notes for an open one. */
export function todoOutcome(row: Row): string {
  if (todoIsDone(row)) return text(row.completion_note) || `done${text(row.completed_at) ? ` ${text(row.completed_at).slice(0, 16)}` : ""}`;
  return text(row.notes);
}

/**
 * One to-do row as a reader should see it. A done row keeps every field except `notes`, which moves to `notes_before_done` with
 * `reading` saying the status and completion note decide. Open rows and non-rows are returned as they are.
 */
export function readableTodo<T>(row: T): T {
  if (!row || typeof row !== "object" || Array.isArray(row)) return row;
  const r = row as unknown as Row;
  const isTodo = "status" in r && ("todo_id" in r || "task_id" in r || "id" in r);
  if (!isTodo || !todoIsDone(r)) return row;
  const { notes, ...rest } = r;
  const out: Row = { ...rest };
  if (text(notes)) out.notes_before_done = notes;
  out.reading = `DONE${text(r.completed_at) ? ` at ${text(r.completed_at).slice(0, 16)}` : ""}. Judge this to-do by its status and completion_note${text(r.completion_note) ? "" : " (none was written)"}; notes_before_done are working notes from before it was completed and are not its current state.`;
  return out as unknown as T;
}

/** A mind_todos read result (list, search, waiting, get): every to-do row in it made readable. Anything else is returned as it is. */
export function readableTodos<T>(data: T): T {
  if (!data || typeof data !== "object") return data;
  if (Array.isArray(data)) return data.map((x) => readableTodo(x)) as unknown as T;
  const d = data as unknown as Row;
  let changed = false;
  const out: Row = { ...d };
  for (const k of ["todos", "items", "tasks", "results"]) {
    if (Array.isArray(d[k])) { out[k] = (d[k] as unknown[]).map((x) => readableTodo(x)); changed = true; }
  }
  if (changed) return out as unknown as T;
  return readableTodo(data);
}

/**
 * A working note the autopilot itself wrote while the item was open ("Not shipped yet: ...", "Held by the quality gate ...").
 * When the autopilot completes such an item it replaces the note, so the record does not contradict its own status.
 */
export const AUTOPILOT_STATUS_NOTE = /^(?:Not shipped yet|Held(?: by the quality gate)?\b|Held:|Needs revision|Needs the owner|Ungraded|Prepared; waiting)/;
