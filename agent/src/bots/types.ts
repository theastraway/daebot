// Shared bot types. A bot is a named persistent agent with its own MIND (a workspace inside the user's account,
// addressed with the user's MAIN key plus the header X-MIND-Bot: <slug>), its own DAEBOT.md and its own threads.

export interface BotRecord {
  id: string;            // b_<12 hex>
  slug: string;          // ^[a-z0-9-]{1,32}$, unique per owner, never "main"
  name: string;
  purpose: string;
  color: string;
  /** Face id from faces.ts (a personality preset). Absent on bots made before faces: the UI shows the letter badge. */
  face?: string;
  /** The Studio island this bot sits on (a department name the user typed, one line, 40 chars). Absent = the General island. Part of the look: it syncs across devices with the later change. */
  department?: string;
  /** Org chart: the slug of the bot this one reports to ("main" = the main Daebot). Absent = reports to the main Daebot. Part of the look: it syncs with the later change. */
  reportsTo?: string;
  /** When the user pinned this bot (ms). Absent = not pinned. Pinned bots sort to the top, in the order they were pinned. Saved per user, so it follows web, desktop and phone. */
  pinnedAt?: number;
  /** Home environment: where this bot was created (MIND Cloud, a machine, a server). Absent on bots made before environments existed. */
  env?: import("../env.ts").EnvTag;
  /** When name, purpose, colour, face or model last changed by the person's hand (ms, the writer's clock). Device sync keeps the later one per group, so an edit on any device reaches every other. */
  profileAt?: number;
  /** When pinning last changed, and when DAEBOT.md last changed (same rule: the later writer wins per group). */
  pinAt?: number;
  instructionsAt?: number;
  createdAt: number;
  updatedAt: number;
  /** Definition version installed (absent = 1). See versions.ts. */
  version?: number;
  /** This bot's own ElevenLabs voice and its settings (see voice.ts). Part of the look: it syncs across devices with the later change. Absent = the default voice. */
  voice?: import("./voice.ts").BotVoice;
  /** LLM override: every turn of THIS bot's threads runs on this model, whatever the header/global choice is. Absent = no override. */
  model?: string;
  /** Remote: this bot's desktop is reachable from other devices (phone, web). Messages sent to it there run on the desktop, with its local tools. Absent = off. */
  remote?: boolean;
  /** When `remote` last changed (ms, the writer's clock). Last writer wins between a desktop and daebot.live. */
  remoteAt?: number;
  /** The last few Remote changes, newest last, so the user sees when and why it turned on (for example "turned on automatically"). */
  remoteLog?: RemoteLogEntry[];
  /** The ONE computer this bot runs on while Run on a computer is on (the environment it was turned on from). It runs only there: if that computer is off the message waits and the person is offered "Move to MIND Cloud"; it never runs on another device. Absent on a bot with Run on a computer off, and on a bot not pinned yet (the migration pins it). Cleared when Run on a computer turns off. */
  remoteDevice?: RemoteDevice;
}

/** A pinned home: the environment id (a computer or a server), its name when it was pinned (the live name comes from the environment list) and its kind. */
export interface RemoteDevice { id: string; name: string; kind?: "machine" | "server" }
export const DEVICE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** What a pin has to look like to be stored (a bad one is dropped, never half kept). */
export function cleanDevice(v: unknown): RemoteDevice | undefined {
  const d = v as Partial<RemoteDevice> | null;
  if (!d || typeof d !== "object" || typeof d.id !== "string" || !DEVICE_ID_RE.test(d.id)) return undefined;
  const name = typeof d.name === "string" ? d.name.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 60) : "";
  return { id: d.id, name: name || "its computer", ...(d.kind === "server" || d.kind === "machine" ? { kind: d.kind } : {}) };
}

export interface RemoteLogEntry { at: number; remote: boolean; by: "user" | "auto"; note: string }
export const MAX_REMOTE_LOG = 20;

/** One line of the roster shown to the model (sessions and bots alike). */
export interface RosterEntry { slug: string; name: string; purpose: string }

/** Thrown by BotsApi for conditions the REST layer maps to a status code. */
export class BotError extends Error {
  status: number;
  code: string;
  extra?: Record<string, unknown>;
  constructor(status: number, code: string, message: string, extra?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

/** What a runtime exposes for its owner's bots. Everything is scoped to ONE owner: another owner's id is simply "not found". */
export interface BotsApi {
  /** MIND is the source of truth for existence: reconciles with GET /bots first (falls back to the local list when MIND is unreachable). */
  list(): Promise<BotRecord[]>;
  /** Local, synchronous view (what prompts and tools read). */
  snapshot(): BotRecord[];
  get(id: string): BotRecord | undefined;
  bySlug(slug: string): BotRecord | undefined;
  create(a: { slug: string; name?: string; purpose?: string; color?: string; face?: unknown }): Promise<BotRecord>;
  /** `model`: a model id sets the override; null or "" clears it. The caller checks the id against the user's model list; the store checks its shape. */
  update(id: string, patch: { name?: string; purpose?: string; color?: string; face?: unknown; model?: string | null; voice?: unknown; pinned?: boolean; remote?: boolean; department?: string | null; reportsTo?: string | null }): BotRecord;
  remove(id: string): Promise<void>;
  /** Moves a bot to the latest definition. Keeps its DAEBOT.md, threads and MIND data. */
  upgrade(id: string): BotRecord;
  /** Turns Remote on or off and logs why. `at` lets a change that happened on another device keep its own time. */
  setRemote?(id: string, remote: boolean, o: { by: "user" | "auto"; note?: string; at?: number; /** The computer it is pinned to (turning on, or moving it). */ device?: RemoteDevice }): BotRecord;
  instructions(id: string): string;
  setInstructions(id: string, text: string): void;
  roster(): RosterEntry[];
  /** Device sync (see sync/bots.ts): this bot's synced fields in wire form. undefined = unknown slug. */
  exportSync?(slug: string): import("../sync/bots.ts").WireBot | undefined;
  /** Device sync: takes in a wire bot (per group, the later change wins; the earlier createdAt wins). true = something changed here. Unknown slugs are ignored (MIND decides existence). */
  applySync?(w: import("../sync/bots.ts").WireBot): boolean;
}

/** An upgrade link is shown to the user as a clickable link, so only m-i-n-d.ai (and its subdomains) over https passes. */
export function safeUpgradeUrl(u: unknown): string | undefined {
  if (typeof u !== "string") return undefined;
  try {
    const x = new URL(u);
    if (x.protocol !== "https:" || x.username || x.password) return undefined;
    const h = x.hostname.toLowerCase();
    return h === "m-i-n-d.ai" || h.endsWith(".m-i-n-d.ai") ? x.href : undefined;
  } catch { return undefined; }
}

export const SLUG_RE = /^[a-z0-9-]{1,32}$/;
export const MAX_INSTRUCTIONS_BYTES = 8 * 1024;

/** The in-process bot-to-bot message bus (set by startGateway; sessions and bots reach it through the bot_talk tool). */
export interface BotBus {
  /** `to` is a bot slug or "main" (the user's own Daebot). waitForReply false = deliver and return; the answer lands in the exchange. */
  talk(req: { owner: string; fromSession: string; selfBot?: string; to: string; message: string; /** The requester's OOC/EMR receipt (validated by bot_talk). Present only on a request for a task. */ decisionReceipt?: string; waitForReply?: boolean; signal?: AbortSignal; /** A handoff card (delegation): rendered into the message; its tier is the recipient turn's router floor. */ card?: import("../types.ts").HandoffCard }): Promise<{ ok: boolean; output: string; exchange?: Extract<import("../types.ts").AgentEvent, { type: "exchange" }> }>;
}
/** Late-bound holder: runtimes are built before the gateway (and its SessionManager) exists. */
export interface BotBusRef { current?: BotBus }
/** What a runtime needs to host bots: where to keep them, and how to reach the bus. */
export interface BotsContext { dir: string; bus: BotBusRef; /** Routines of every bot (created on first use). */ routines?: import("../routines/store.ts").RoutineHub; /** Agent exchanges (the pair transcripts users open from a card); created on first use. */ exchanges?: import("./exchanges.ts").ExchangeHub; /** Late-bound helpers the gateway lends bot_manage (plan models, cleanup after a delete). */ manage?: { current?: import("./manage-tool.ts").BotManageHooks } }
