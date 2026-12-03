// Daebot Studio: what each working bot is doing right now, in plain words ("Reading acme.com/pricing", "Running tests", "Waiting on you"),
// for the speech bubble over its desk. The gateway feeds every run event of every session to an ActivityBook (runs.onEvent); the book keeps
// one line per running session and, from the provider's own token counts, how full that session's context window is. Nothing here trusts
// the model: tool args are reduced to a verb and at most a file name, a host and path, or a short search phrase. Shell commands are never
// shown (they can carry secrets), URLs lose their query string and fragment, and every line is clipped to one short line.

/** How long a session without events still counts as active (a run that died without a "done"). */
export const ACTIVITY_TTL_MS = 10 * 60 * 1000;
export const MAX_LINE = 48;

export interface BotActivity {
  /** The plain-words line for the bubble. */
  doing: string;
  at: number;
  /** "need": the turn is paused on the user (a permission card). */
  kind: "work" | "need";
  /** Share of the context window still free, 0-100, from the last model call's prompt tokens. Absent when the provider reported none. */
  contextLeft?: number;
  /** The tokens behind contextLeft, for the tooltip. */
  contextUsed?: number;
  contextWindow?: number;
}

// eslint-disable-next-line no-control-regex
const clip = (v: unknown, max = MAX_LINE): string => { const s = String(v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim(); return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s; };
const str = (v: unknown): string => (typeof v === "string" ? v : "");
/** The last part of a path ("src/app/pricing.tsx" -> "pricing.tsx"). */
export const baseName = (p: string): string => clip(p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "", 32);

/** host/path of a URL with no scheme, query, fragment or credentials; "" when it is not an http(s) URL. */
export function shortUrl(raw: unknown): string {
  let u: URL;
  try { u = new URL(str(raw).trim()); } catch { return ""; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return "";
  const host = u.hostname.replace(/^www\./, "");
  const path = u.pathname.replace(/\/+$/, "");
  // Long ids in a path (tokens, hashes) are dropped: only short readable segments stay.
  const segs = path.split("/").filter(Boolean).filter((s) => s.length <= 24 && !/[0-9a-f]{12,}/i.test(s));
  return clip(host + (segs.length ? `/${segs.slice(-2).join("/")}` : ""), 40);
}

/** What a shell command is for, never the command itself. */
export function shellLine(cmd: unknown): string {
  const c = str(cmd).toLowerCase();
  if (/\b(test|jest|vitest|pytest|mocha|node --test|go test|cargo test)\b/.test(c)) return "Running tests";
  if (/\b(tsc|lint|eslint|typecheck)\b/.test(c)) return "Checking the code";
  if (/\bgit (push|pull|fetch)\b/.test(c)) return "Syncing code";
  if (/\bgit (commit|add)\b/.test(c)) return "Committing changes";
  if (/\bgit\b/.test(c)) return "Looking at git";
  if (/\b(npm|pnpm|yarn|pip|brew|cargo) (i|install|add)\b/.test(c)) return "Installing packages";
  if (/\b(build|make|bundle|compile)\b/.test(c)) return "Building";
  if (/\b(deploy|publish|release)\b/.test(c)) return "Shipping a release";
  return "Running a command";
}

/** One tool call as plain words. Unknown tools read "Using <tool name>". */
export function actionLine(tool: unknown, args: unknown): string {
  const t = str(tool);
  const a = (args && typeof args === "object" ? args : {}) as Record<string, unknown>;
  const file = baseName(str(a.path) || str(a.file_path) || str(a.file));
  const q = clip(str(a.query) || str(a.q), 30);
  switch (t) {
    case "bash": case "terminal": case "process": return shellLine(a.command ?? a.cmd ?? a.input);
    case "read_file": case "read_document": return file ? `Reading ${file}` : "Reading a file";
    case "write_file": return file ? `Writing ${file}` : "Writing a file";
    case "edit_file": return file ? `Editing ${file}` : "Editing a file";
    case "glob": case "grep": return "Searching the code";
    case "web_search": return q ? `Searching the web for "${q}"` : "Searching the web";
    case "web_fetch": case "browser": { const u = shortUrl(a.url ?? a.to); return u ? `Reading ${u}` : t === "browser" ? "Using the browser" : "Reading a web page"; }
    case "view_photo": return "Looking at a photo";
    case "image_generate": return "Making an image";
    case "video_generate": return "Making a video";
    case "media_workflow": return "Running a media workflow";
    case "screen": case "computer": return "Using the computer";
    case "simulator": return "Testing on the simulator";
    case "advisor": return "Asking the advisor";
    case "decide": return "Weighing a decision";
    case "apple_calendar": return "Checking the calendar";
    case "gods_eye": return "Looking at the map";
    case "bot_talk": return "Talking to a teammate bot";
    case "task_board": case "task_decision": case "todo": case "todos": return "Updating the board";
    case "studio_build": case "studio_edit": return "Arranging the office";
    case "studio_counter": case "studio_pipeline": return "Updating the numbers";
    case "helper": return "Sending out a helper";
    case "loop": return "Running a work loop";
  }
  if (t.startsWith("mind_")) return /remember|save|record|create|update|add/.test(t) ? "Saving to MIND" : "Checking MIND";
  const pretty = t.replace(/^mcp__(?:[^_]|_(?!_))+__/, "").replace(/[_-]+/g, " ").trim();
  return pretty ? clip(`Using ${pretty}`) : "Working";
}

/** Context left in percent of the window; undefined when the counts are missing or nonsense (never a made-up number). */
export function contextLeftPct(promptTokens: unknown, window: unknown): number | undefined {
  const p = Number(promptTokens), w = Number(window);
  if (!Number.isFinite(p) || !Number.isFinite(w) || p <= 0 || w <= 0) return undefined;
  return Math.max(0, Math.min(100, Math.round(100 * (1 - p / w))));
}

interface Slot { owner: string; bot: string; doing: string; at: number; kind: "work" | "need"; openTools: number; used?: number }

/** Live lines per session. The caller resolves a session to its owner and bot; peer (bot-to-bot) threads are not fed. */
export class ActivityBook {
  private slots = new Map<string, Slot>();
  private window: number;
  constructor(window: number) { this.window = window; }
  /** One run event. Returns true when the line a bubble shows changed (worth a nudge to open Studios). */
  note(sessionId: string, who: { owner: string; bot: string } | undefined, ev: { type: string; tool?: unknown; args?: unknown; usage?: { promptTokens?: unknown } }, now = Date.now()): boolean {
    if (ev.type === "done") return this.slots.delete(sessionId);
    if (!who) return false;
    let s = this.slots.get(sessionId);
    const fresh = !s;
    if (!s) { s = { owner: who.owner, bot: who.bot, doing: "Thinking", at: now, kind: "work", openTools: 0 }; this.slots.set(sessionId, s); }
    const before = fresh ? "" : `${s.kind}|${s.doing}`;
    s.at = now;
    if (ev.type === "toolStart") { s.openTools++; s.kind = "work"; s.doing = actionLine(ev.tool, ev.args); }
    else if (ev.type === "toolEnd") s.openTools = Math.max(0, s.openTools - 1);
    else if (ev.type === "permission") { s.kind = "need"; s.doing = "Waiting on you"; }
    else if (ev.type === "permissionResolved") { s.kind = "work"; s.doing = "Back to work"; }
    else if (ev.type === "text" && !s.openTools && s.kind === "work") s.doing = "Writing the answer";
    // A model call made inside a tool (an image model, a sub-agent) is not this session's context.
    else if (ev.type === "usage" && !s.openTools) { const p = Number(ev.usage?.promptTokens); if (Number.isFinite(p) && p > 0) s.used = p; }
    return `${s.kind}|${s.doing}` !== before;
  }
  /** The newest line per bot of one owner (a bot with two running sessions shows the latest). */
  forOwner(owner: string, now = Date.now()): Record<string, BotActivity> {
    const out: Record<string, BotActivity> = {};
    for (const [id, s] of this.slots) {
      if (now - s.at > ACTIVITY_TTL_MS) { this.slots.delete(id); continue; }
      if (s.owner !== owner) continue;
      const cur = out[s.bot];
      // Waiting on you beats work; otherwise the newest line wins.
      if (cur && (cur.kind === s.kind ? cur.at >= s.at : cur.kind === "need")) continue;
      const left = contextLeftPct(s.used, this.window);
      out[s.bot] = { doing: s.doing, at: s.at, kind: s.kind, ...(left !== undefined ? { contextLeft: left, contextUsed: s.used, contextWindow: this.window } : {}) };
    }
    return out;
  }
}

/** The Studio view with each bot's live line added (bots without one are left as they are). */
export function withActivity<V extends { bots: { id: string }[] }>(view: V, acts: Record<string, BotActivity>): V {
  if (!view || !Array.isArray(view.bots)) return view;
  return { ...view, bots: view.bots.map((b) => (acts[b.id] ? { ...b, activity: acts[b.id] } : b)) };
}
