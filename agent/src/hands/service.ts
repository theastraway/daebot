// Hands in the Daebot desktop app: the switch, the consent, one helper process, hold to talk, and the local timing file. Design: docs/HANDS.md.
// Off until the user turns it on and agrees to what is sent. Local gateways only: a hosted server never builds one of these.
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Provider } from "../types.ts";
import { HandsEngine } from "./engine.ts";
import type { HandsMode, TaskView, Timing } from "./engine.ts";
import { HandsFailure, HelperProcess, helperPath } from "./helper.ts";
import type { HandsHelper, Perms } from "./helper.ts";

/** Raise this when what is sent, or where, changes: the user is asked again. */
export const CONSENT_VERSION = 1;
/** What Hands uses unless the user picks another model, and the only hosts that may see a screen with it. Both hosts are on OpenRouter's
 *  zero data retention list (checked Dec 16 2026). A model with no entry here still goes only to zero retention hosts, chosen per call. */
export const HANDS_MODEL = "anthropic/claude-haiku-5.5";
export const HANDS_HOSTS: Record<string, string[]> = {
  "anthropic/claude-haiku-5.5": ["amazon-bedrock", "google-vertex"],
  "deepseek/deepseek-v4.1-flash": ["fireworks/us", "together/us", "baseten/us"],
};
export const MODES: HandsMode[] = ["show", "background", "full", "guide"];
export interface HandsSettings { on: boolean; consent: number; mode: HandsMode; talk: boolean; model: string }
const FRESH: HandsSettings = { on: false, consent: 0, mode: "show", talk: true, model: "" };

let apps: { at: number; names: Set<string> } | undefined;
/** Is this the name of an app on this Mac? Lets "open Safari" run with no model. */
export function installedApp(name: string): boolean {
  if (!apps || Date.now() - apps.at > 300_000) {
    const names = new Set<string>(["finder"]);
    for (const d of ["/Applications", "/Applications/Utilities", "/System/Applications", "/System/Applications/Utilities", "/System/Cryptexes/App/System/Applications", join(homedir(), "Applications")]) {
      try { for (const f of readdirSync(d)) if (f.endsWith(".app")) names.add(f.slice(0, -4).toLowerCase()); } catch { /* no such folder */ }
    }
    apps = { at: Date.now(), names };
  }
  return apps.names.has(name.trim().toLowerCase());
}

export interface HandsModels { provider: Provider; main: string; fast: string; seesImages: boolean; guarded: boolean; readOnly: boolean }
export interface HandsDeps {
  dir: string;
  /** The model for a request, on the account's normal route. Throws a plain sentence when a spend cap is reached. */
  models: (chosen: string) => HandsModels;
  env?: NodeJS.ProcessEnv;
  start?: () => Promise<{ helper: HandsHelper; perms: Perms }>;
}

export class HandsService {
  private d: HandsDeps;
  private s: HandsSettings;
  private helper?: HandsHelper;
  private starting?: Promise<HandsEngine>;
  private engine?: HandsEngine;
  private perms?: Perms;
  private talk?: { id?: string; text: string };
  private note?: string;

  constructor(d: HandsDeps) {
    this.d = d;
    let saved: Partial<HandsSettings> = {};
    try { saved = JSON.parse(readFileSync(this.file, "utf8")) as Partial<HandsSettings>; } catch { /* first use */ }
    this.s = { ...FRESH, ...saved, mode: MODES.includes(saved.mode as HandsMode) ? saved.mode! : FRESH.mode };
    if (this.s.consent !== CONSENT_VERSION) this.s.on = false;
    if (this.s.on && this.available()) void this.ready().catch(() => {});
  }
  private get file(): string { return join(this.d.dir, "hands.json"); }
  available(): boolean { return this.d.start !== undefined || (process.platform === "darwin" && helperPath(this.d.env) !== undefined); }

  state(): { available: boolean; settings: HandsSettings; consentVersion: number; perms?: Perms; task?: TaskView; note?: string; listening: boolean } {
    const task = this.engine?.view();
    return { available: this.available(), settings: { ...this.s }, consentVersion: CONSENT_VERSION, listening: this.talk !== undefined, ...(this.perms ? { perms: this.perms } : {}), ...(task ? { task } : {}), ...(this.note ? { note: this.note } : {}) };
  }

  /** Changes settings. Turning it on needs `consent` to be the current version. */
  async set(p: Record<string, unknown>): Promise<void> {
    if (p.consent === CONSENT_VERSION) this.s.consent = CONSENT_VERSION;
    if (typeof p.mode === "string" && MODES.includes(p.mode as HandsMode)) this.s.mode = p.mode as HandsMode;
    if (typeof p.talk === "boolean") this.s.talk = p.talk;
    if (typeof p.model === "string" && p.model.length <= 120) this.s.model = p.model;
    if (p.on === true) { if (this.s.consent !== CONSENT_VERSION) throw new HandsFailure("consent", "Read and agree to what is sent first."); this.s.on = true; }
    if (p.on === false) { this.s.on = false; await this.close(); }
    mkdirSync(this.d.dir, { recursive: true });
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.s), { mode: 0o600 }); renameSync(`${this.file}.tmp`, this.file);
    if (this.s.on) { await this.ready(); await this.watch(); }
  }

  async say(text: string, o: { final: boolean; id?: string; pid?: number; spoken?: boolean; mode?: string }): Promise<string> {
    const e = await this.ready();
    this.note = undefined;
    return e.say(text.slice(0, 2000), { final: o.final, id: o.id, pid: o.pid, spoken: o.spoken, mode: MODES.includes(o.mode as HandsMode) ? o.mode as HandsMode : this.s.mode });
  }
  async stop(): Promise<void> { this.talk = undefined; await this.engine?.stop(); }
  async resume(): Promise<void> { await this.engine?.resume(); }
  answer(id: string, value: string): boolean { return this.engine?.answer(id, value) ?? false; }
  /** Re-reads the permissions, or shows the macOS prompt for one. Only from a button the user pressed. */
  async permissions(ask?: string): Promise<Perms> {
    await this.ready();
    this.perms = await this.helper!.call(ask ? "perms.ask" : "perms", ask ? { which: ask } : {}) as Perms;
    return this.perms;
  }
  async apps(): Promise<unknown> { await this.ready(); return (await this.helper!.call("apps")).apps; }
  async close(): Promise<void> { await this.engine?.stop().catch(() => {}); this.helper?.close(); this.helper = undefined; this.engine = undefined; this.starting = undefined; this.talk = undefined; }

  // ---- inside ----

  private ready(): Promise<HandsEngine> {
    if (!this.s.on) return Promise.reject(new HandsFailure("off", "Hands is off."));
    return this.starting ??= this.boot().catch((e) => { this.starting = undefined; throw e; });
  }
  private async boot(): Promise<HandsEngine> {
    const start = this.d.start ?? (() => { const p = helperPath(this.d.env); if (!p) throw new HandsFailure("unsupported", "Hands needs the Daebot Mac app."); return HelperProcess.start(p, "Daebot"); });
    const { helper, perms } = await start();
    this.helper = helper; this.perms = perms;
    if (!perms.accessibility) this.waitForAccess(helper);
    const engine = new HandsEngine({ helper, models: () => this.d.models(this.s.model), isApp: installedApp, log: (t) => this.log(t) });
    this.engine = engine;
    helper.on("event", (e) => this.onEvent(e));
    if (this.d.env?.DAEBOT_HANDS_EVENTS) engine.on("view", (v) => this.event({ ev: "view", v })); // test builds only
    await this.watch();
    return engine;
  }
  /** The user turns Accessibility on in System Settings, so look again now and then, then start listening for the talk keys. */
  private waitForAccess(helper: HandsHelper): void {
    const t = setInterval(() => {
      if (this.helper !== helper) return clearInterval(t);
      void helper.call("perms").then((p) => { this.perms = p as Perms; if (this.perms.accessibility) { clearInterval(t); void this.watch(); } }).catch(() => {});
    }, 2000);
    t.unref?.();
  }
  private async watch(): Promise<void> { if (this.perms?.accessibility) await this.helper?.call("watch", { hold: this.s.talk ? "ctrl_option" : null }).catch(() => {}); }

  private onEvent(e: Record<string, any>): void {
    if (this.d.env?.DAEBOT_HANDS_EVENTS) this.event(e);
    if (e.ev === "gone") { this.helper = undefined; this.engine = undefined; this.starting = undefined; this.talk = undefined; return; }
    if (e.ev === "hold") {
      if (e.down) {
        if (!this.perms?.speech || !this.perms.microphone) { this.tell("To talk, allow the microphone and speech recognition in Daebot, under Hands. You can still type."); return; }
        this.talk = { text: "" }; this.note = undefined;
        void this.helper?.call("bubble", { title: "Listening", steps: [], state: "working" }).catch(() => {});
        void this.helper?.call("listen.start").catch((x) => { this.talk = undefined; this.tell(x instanceof Error ? x.message : String(x)); });
      } else if (this.talk) {
        const t = this.talk;
        void this.helper?.call("listen.stop").catch(() => {});
        if (e.cancelled) { this.talk = undefined; void this.helper?.call("bubble.hide").catch(() => {}); void this.engine?.stop(); return; }
        setTimeout(() => { if (this.talk === t) this.heard(t.text, true); }, 700).unref?.(); // the last words arrive a moment later
      }
    } else if (e.ev === "speech" && this.talk) this.heard(String(e.text ?? ""), e.final === true);
    else if (e.ev === "speech.error" && this.talk) { this.talk = undefined; this.tell(/dictation|siri/i.test(String(e.error)) ? "Talking needs Dictation. Turn it on in System Settings, Keyboard. You can still type." : `I could not hear that. ${String(e.error ?? "")}`); }
  }
  /** Says it where the user is looking: the Daebot window may be closed. */
  private tell(text: string): void {
    this.note = text;
    const h = this.helper;
    void h?.call("bubble", { title: text, steps: [], state: "finished" }).catch(() => {});
    setTimeout(() => { if (this.note === text && !this.talk) void h?.call("bubble.hide").catch(() => {}); }, 6000).unref?.();
  }
  private heard(text: string, final: boolean): void {
    const t = this.talk;
    if (!t || !this.engine) return;
    t.text = text || t.text;
    if (t.text || final) t.id = this.engine.say(t.text, { final, id: t.id, mode: this.s.mode, spoken: true });
    if (final) this.talk = undefined;
  }

  /** Durations only, on this Mac. Starts over at 1 MB. */
  private log(t: Timing): void { this.append("hands-timings.jsonl", t); }
  private event(e: unknown): void { this.append("hands-events.jsonl", { at: Date.now(), ...(e as object) }); }
  private append(name: string, row: unknown): void {
    const f = join(this.d.dir, name);
    try { mkdirSync(this.d.dir, { recursive: true }); if (existsSync(f) && statSync(f).size > 1_000_000) renameSync(f, `${f}.old`); appendFileSync(f, JSON.stringify(row) + "\n", { mode: 0o600 }); } catch { /* never stops the work */ }
  }
}
