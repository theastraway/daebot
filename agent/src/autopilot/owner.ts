// Owner groups (autopilot v4): one person often owns several company accounts (Jordan owns Initech, Umbrella Edge, Hooli AI, Vandelay and
// AC Squared). Each company runs its own autopilot with its own MIND key, so before v4 every company's bots asked the same person to
// "connect a support mailbox" or "connect analytics" once per company, and the setup queue grew every cycle (22 to 33, Dec 1-2 2026).
//
// A company joins a group with PUT /autopilot/config {ownerGroup}. The group keeps ONE open setup ask per topic (support mailbox, community
// and social, analytics, finance data, GitHub, dev monitoring, CRM), on the board of the company that filed it first (its "home").
// Another company of the same group that wants the same connection does not file a second ask: its request becomes a note, and the home
// company's next cycle adds the notes to the open ask as one comment. When the home ask is closed (the owner connected it, or rejected
// it), the home cycle drops the entry and the next company that needs the connection files a fresh ask.
//
// State: DATA_DIR/autopilot/_owner-groups.json (0600, atomic rename), shared by every company account on this deployment. The process is
// single-threaded and every change is a synchronous read-modify-write, so cycles of several companies running side by side never tear it.
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface GroupNote { company: string; text: string; at: number }
export interface GroupAsk { owner: string; company: string; todoId: string; at: number; notes: GroupNote[]; noted?: string[] }
/** A sibling company's packet of the same theme, carried by the home packet (its steps, as the owner reads them). */
export interface PacketMember { company: string; todoId: string; steps: { action: string; to?: string }[]; at: number }
/** The owner-wide decision of one theme: the home company's packet, and the siblings' packets it covers. */
export interface GroupPacket { owner: string; company: string; todoId: string; at: number; members: Record<string, PacketMember> }
/** The owner's decision on an owner-wide packet (home to-do id -> decision), for the siblings to apply to their own packets. */
export interface GroupDecision { decision: "approved" | "rejected"; at: number; company: string }
interface GroupData { asks: Record<string, GroupAsk>; packets?: Record<string, GroupPacket>; decisions?: Record<string, GroupDecision> }
interface FileData { v: 1; groups: Record<string, GroupData> }

const NOTES_MAX = 20;
const NOTED_MAX = 200;
const GROUP_RE = /^[a-z0-9][a-z0-9._-]{0,39}$/;

/** A group name as stored: lowercase, short, safe; anything else is no group. */
export function cleanGroup(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const g = v.trim().toLowerCase();
  return GROUP_RE.test(g) ? g : undefined;
}

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().slice(0, 160);

export class OwnerGroups {
  private file: string;
  private dir: string;
  private data: FileData = { v: 1, groups: {} };
  private loaded = false;

  constructor(root: string) {
    this.dir = join(root, "autopilot");
    this.file = join(this.dir, "_owner-groups.json");
  }

  private load(): void {
    // Re-read every time: a second process (a deploy overlap) may have written it; the last write wins, like the per-owner stores.
    try {
      const j = JSON.parse(readFileSync(this.file, "utf8"));
      if (j && j.v === 1 && j.groups && typeof j.groups === "object") this.data = j as FileData;
    } catch { if (!this.loaded) this.data = { v: 1, groups: {} }; }
    this.loaded = true;
  }

  private save(): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data), { mode: 0o600 });
    renameSync(tmp, this.file);
    try { chmodSync(this.file, 0o600); } catch { /* best effort */ }
  }

  private group(g: string): GroupData {
    const have = this.data.groups[g];
    if (have && have.asks && typeof have.asks === "object") return have;
    const fresh: GroupData = { asks: {} };
    this.data.groups[g] = fresh;
    return fresh;
  }

  /** The open setup ask of the group for a topic, if one is registered. */
  ask(group: string, topic: string): GroupAsk | undefined {
    this.load();
    return this.data.groups[group]?.asks?.[topic];
  }

  /** Every ask a company is home to (its cycle keeps them current). */
  homeOf(group: string, owner: string): [string, GroupAsk][] {
    this.load();
    return Object.entries(this.data.groups[group]?.asks ?? {}).filter(([, a]) => a.owner === owner);
  }

  /** Registers an open ask as the group's one ask for the topic. An existing entry of another company is kept (first one wins). */
  register(group: string, topic: string, a: { owner: string; company: string; todoId: string; at: number }): GroupAsk {
    this.load();
    const g = this.group(group);
    const have = g.asks[topic];
    if (have && (have.owner !== a.owner || have.todoId === a.todoId)) return have;
    g.asks[topic] = { ...a, notes: have?.owner === a.owner ? have.notes : [], noted: have?.owner === a.owner ? have.noted : [] };
    this.save();
    return g.asks[topic];
  }

  /**
   * Another company of the group needs the same connection: one note per company and wording (a bot asking again every cycle adds
   * nothing). Returns false when that note was already taken.
   */
  note(group: string, topic: string, company: string, text: string, at: number): boolean {
    this.load();
    const a = this.data.groups[group]?.asks?.[topic];
    if (!a) return false;
    const key = `${norm(company)}|${norm(text)}`;
    const noted = a.noted ?? [];
    if (noted.includes(key)) return false;
    a.noted = [...noted, key].slice(-NOTED_MAX);
    a.notes = [...(a.notes ?? []), { company, text: text.slice(0, 400), at }].slice(-NOTES_MAX);
    this.save();
    return true;
  }

  /** The notes waiting for the home company to add to its ask; they are cleared once taken. */
  takeNotes(group: string, topic: string, owner: string): GroupNote[] {
    this.load();
    const a = this.data.groups[group]?.asks?.[topic];
    if (!a || a.owner !== owner || !a.notes?.length) return [];
    const out = a.notes;
    a.notes = [];
    this.save();
    return out;
  }

  /** The home ask was closed (connected, rejected or gone): the next company that needs the connection files a fresh ask. */
  drop(group: string, topic: string, owner: string): void {
    this.load();
    const g = this.data.groups[group];
    if (!g?.asks?.[topic] || g.asks[topic].owner !== owner) return;
    delete g.asks[topic];
    this.save();
  }

  // ---------------------------------------------------------------- owner-wide decision packets (one per theme per owner)
  /** The group's owner-wide packet for a theme. */
  packet(group: string, theme: string): GroupPacket | undefined {
    this.load();
    return this.data.groups[group]?.packets?.[theme];
  }

  /** The company's decision becomes the theme's owner-wide decision unless one is already registered (first one wins). */
  registerPacket(group: string, theme: string, a: { owner: string; company: string; todoId: string; at: number }): GroupPacket {
    this.load();
    const g = this.group(group);
    g.packets ??= {};
    const have = g.packets[theme];
    // An entry stays until its company drops it (the home cycle drops a closed one first), so the home never flips between two items.
    if (have) return have;
    g.packets[theme] = { ...a, members: {} };
    this.save();
    return g.packets[theme];
  }

  /** The themes whose owner-wide decision this company holds. */
  packetsOf(group: string, owner: string): [string, GroupPacket][] {
    this.load();
    return Object.entries(this.data.groups[group]?.packets ?? {}).filter(([, p]) => p.owner === owner);
  }

  /** The themes where this company's decision is listed on another company's owner-wide decision. */
  memberOf(group: string, owner: string): [string, PacketMember][] {
    this.load();
    return Object.entries(this.data.groups[group]?.packets ?? {}).filter(([, p]) => p.members?.[owner]).map(([t, p]) => [t, p.members[owner]]);
  }

  /** A sibling's packet is covered by the owner-wide one: its steps are listed there. Returns false when nothing changed. */
  cover(group: string, theme: string, owner: string, m: Omit<PacketMember, "at">, at: number): boolean {
    this.load();
    const p = this.data.groups[group]?.packets?.[theme];
    if (!p || p.owner === owner) return false;
    const have = p.members[owner];
    if (have && have.todoId === m.todoId && JSON.stringify(have.steps) === JSON.stringify(m.steps)) return false;
    p.members[owner] = { ...m, steps: m.steps.slice(0, 40), at };
    this.save();
    return true;
  }

  /** A sibling's packet is closed or no longer covered. */
  uncover(group: string, theme: string, owner: string): void {
    this.load();
    const p = this.data.groups[group]?.packets?.[theme];
    if (!p?.members?.[owner]) return;
    delete p.members[owner];
    this.save();
  }

  /** The home packet was closed: the theme has no owner-wide packet until a company registers a new one. */
  dropPacket(group: string, theme: string, owner: string): void {
    this.load();
    const g = this.data.groups[group];
    if (!g?.packets?.[theme] || g.packets[theme].owner !== owner) return;
    delete g.packets[theme];
    this.save();
  }

  /** The owner decided the owner-wide packet (all its steps): the siblings apply it to their own packets. Kept 14 days. */
  decide(group: string, homeTodoId: string, d: GroupDecision): void {
    this.load();
    const g = this.group(group);
    g.decisions ??= {};
    for (const [k, v] of Object.entries(g.decisions)) if (d.at - v.at > 14 * 86_400_000) delete g.decisions[k];
    g.decisions[homeTodoId] = d;
    this.save();
  }

  decisionOf(group: string, homeTodoId: string): GroupDecision | undefined {
    this.load();
    return this.data.groups[group]?.decisions?.[homeTodoId];
  }

  /** The whole group (GET /autopilot shows it). */
  view(group: string): Record<string, Omit<GroupAsk, "noted">> {
    this.load();
    const out: Record<string, Omit<GroupAsk, "noted">> = {};
    for (const [k, v] of Object.entries(this.data.groups[group]?.asks ?? {})) { const { noted: _n, ...rest } = v; out[k] = rest; }
    return out;
  }
}
