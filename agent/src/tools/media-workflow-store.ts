// Saved media workflows and paused runs of ONE owner, on disk: DATA_DIR/media-workflows/<owner>.json (0600, written atomically), the same
// per-owner file pattern as media-links and the studio store. In memory only when the host gave no data dir (tests, a bare CLI).
// Only the media_workflow tool writes here; every string was cleaned by parseWorkflow before it is stored.
import { readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { Workflow } from "./media-workflow-graph.ts";

export const MAX_SAVED = 50;
export const MAX_RUNS = 20;
export const RUN_TTL_MS = 7 * 24 * 60 * 60_000;

export interface SavedWorkflow { name: string; workflow: Workflow; savedAt: number; updatedAt: number }
/** One output of a node: a chat photo id (p3), a clip job id (mj_...) or an https link, with the line that shows it in the chat. */
export interface RunItem { ref: string; line?: string }
export interface RunState {
  id: string;
  sessionId: string;
  workflow: Workflow;
  /** Bound inputs: name -> value (photo id, job id, https link or text). */
  inputs: Record<string, string>;
  outputs: Record<string, RunItem[]>;
  /** Choices for pick nodes: node id -> 1-based index into the source's outputs. */
  picks: Record<string, number>;
  done: string[];
  spentUsd: number;
  confirmed: boolean;
  status: "running" | "paused" | "failed" | "stopped" | "done";
  /** Paused at this pick node, or failed / stopped at this node. */
  at?: string;
  createdAt: number;
  updatedAt: number;
}
interface FileShape { v: 1; saved: Record<string, SavedWorkflow>; runs: RunState[] }

export class WorkflowStore {
  private data: FileShape = { v: 1, saved: {}, runs: [] };
  private file?: string;
  private now: () => number;
  private writing: Promise<void> = Promise.resolve();

  constructor(o: { file?: string; now?: () => number } = {}) {
    this.file = o.file;
    this.now = o.now ?? Date.now;
    if (this.file) {
      try {
        const j = JSON.parse(readFileSync(this.file, "utf8"));
        if (j && typeof j === "object" && j.v === 1) this.data = { v: 1, saved: j.saved && typeof j.saved === "object" ? j.saved : {}, runs: Array.isArray(j.runs) ? j.runs : [] };
      } catch { /* none yet */ }
    }
  }

  list(): SavedWorkflow[] { return Object.values(this.data.saved).sort((a, b) => a.name.localeCompare(b.name)); }
  get(name: string): SavedWorkflow | undefined { return this.data.saved[name]; }

  async save(name: string, workflow: Workflow): Promise<{ ok: true; replaced: boolean } | { ok: false; error: string }> {
    const had = this.data.saved[name];
    if (!had && Object.keys(this.data.saved).length >= MAX_SAVED) return { ok: false, error: `you have ${MAX_SAVED} saved workflows; delete one first` };
    const at = this.now();
    this.data.saved[name] = { name, workflow: { ...workflow, name }, savedAt: had?.savedAt ?? at, updatedAt: at };
    await this.flush();
    return { ok: true, replaced: !!had };
  }

  async remove(name: string): Promise<boolean> {
    if (!this.data.saved[name]) return false;
    delete this.data.saved[name];
    await this.flush();
    return true;
  }

  run(id: string): RunState | undefined { return this.data.runs.find((r) => r.id === id); }
  /** The newest paused or failed run of a chat (what "go on" / "use the second one" refers to). */
  latestOpen(sessionId: string): RunState | undefined {
    return [...this.data.runs].reverse().find((r) => r.sessionId === sessionId && (r.status === "paused" || r.status === "failed" || r.status === "stopped"));
  }

  async putRun(r: RunState): Promise<void> {
    r.updatedAt = this.now();
    const cutoff = this.now() - RUN_TTL_MS;
    this.data.runs = this.data.runs.filter((x) => x.id !== r.id && x.updatedAt >= cutoff);
    this.data.runs.push(r);
    if (this.data.runs.length > MAX_RUNS) this.data.runs.splice(0, this.data.runs.length - MAX_RUNS);
    await this.flush();
  }

  private flush(): Promise<void> {
    if (!this.file) return Promise.resolve();
    const file = this.file;
    const body = JSON.stringify(this.data);
    // One write at a time, in order; a failed write leaves the in-memory copy serving this process.
    this.writing = this.writing.then(async () => {
      try {
        await mkdir(dirname(file), { recursive: true, mode: 0o700 });
        const tmp = `${file}.${process.pid}.tmp`;
        await writeFile(tmp, body, { mode: 0o600 });
        await rename(tmp, file);
      } catch { /* keep serving from memory */ }
    });
    return this.writing;
  }
}
