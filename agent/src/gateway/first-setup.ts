// The first-run picks and the official tester tools, both kept in the person's MIND. Every call goes to MIND with the SIGNED-IN
// USER'S OWN key; MIND decides who is a tester and who still needs the setup, this file only passes the question on.
//   GET  /apps/setup             { needed, interests, custom, details, about }
//   POST /apps/setup             save the picks, or { action: "skip" }
//   GET  /apps/tester            { tester, username, hello, cleared }   cleared: Daebot's side was just emptied after a reset in MIND
//   GET  /apps/tester/feedback   what this tester has said, with Daebot's replies
//   POST /apps/tester/feedback   one message: MIND stores it first, then answers
//   POST /apps/tester/reset      { confirm: "RESET" }: wipes the account at MIND, then its chats and bots here
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Principal } from "../auth/users.ts";

export interface SetupAnswer { status: number; body: Record<string, unknown> }
export interface FirstSetupOptions {
  /** MIND's developer API base (.../developer/v1); these routes live next to it. */
  baseUrl: string;
  keyFor: (p: Principal) => string | undefined;
  /** Removes what this server keeps for one person: chats and bots. */
  wipe: (owner: string) => Promise<void>;
  /** Remembers the last reset already applied here, per person. */
  file: string;
  fetchImpl?: typeof fetch;
}

const SIGN_IN = "Sign in with MIND first.";
const FAILED: SetupAnswer = { status: 502, body: { error: "MIND could not be reached. Try again in a moment." } };

export class FirstSetup {
  private o: FirstSetupOptions;
  private root: string;
  private seen: Record<string, string> = {};
  private wiping = new Map<string, Promise<void>>();

  constructor(o: FirstSetupOptions) {
    this.o = o;
    this.root = o.baseUrl.replace(/\/+$/, "").replace(/\/developer\/v1$/, "");
    try { if (existsSync(o.file)) this.seen = JSON.parse(readFileSync(o.file, "utf8")) as Record<string, string>; } catch { this.seen = {}; }
  }

  private async call(key: string, method: string, path: string, body?: unknown, ms = 20_000): Promise<SetupAnswer> {
    try {
      const r = await (this.o.fetchImpl ?? fetch)(`${this.root}${path}`, {
        method, headers: { "X-API-Key": key, Accept: "application/json", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(ms),
      });
      const j = await r.json().catch(() => ({})) as Record<string, unknown>;
      if (r.ok) return { status: 200, body: j };
      const why = typeof j.detail === "string" ? j.detail : "That did not go through. Try again in a moment.";
      return { status: r.status >= 500 ? 502 : r.status, body: { error: why } };
    } catch { return FAILED; }
  }

  /** Empties this server's side once per reset, however many tabs ask at the same time. */
  private async apply(owner: string, resetAt: string): Promise<boolean> {
    if (!resetAt || (this.seen[owner] ?? "") >= resetAt) return false;
    let run = this.wiping.get(owner);
    if (!run) {
      run = this.o.wipe(owner).then(() => {
        this.seen[owner] = resetAt;
        mkdirSync(dirname(this.o.file), { recursive: true });
        const tmp = `${this.o.file}.tmp`;
        writeFileSync(tmp, JSON.stringify(this.seen), { mode: 0o600 });
        renameSync(tmp, this.o.file);
      }).finally(() => { this.wiping.delete(owner); });
      this.wiping.set(owner, run);
    }
    await run;
    return true;
  }

  /** A key this server has not seen before, checked against MIND: the account may have been reset there, which also ended the sign-in kept
   *  here. `adopt` puts the new key in its place when that sign-in is older than the reset (also after a reset made here), before this
   *  server's side is emptied. True = a reset was applied. */
  async catchUp(owner: string, key: string, signedInAt: number, adopt: () => void): Promise<boolean> {
    const r = await this.call(key, "GET", "/tester-account/me", undefined, 8_000);
    const at = r.status === 200 && r.body.tester === true ? String(r.body.reset_at ?? "") : "";
    if (!at) return false;
    if (!(signedInAt > Date.parse(at))) adopt();
    return this.apply(owner, at);
  }

  handles(path: string): boolean { return path === "/apps/setup" || path === "/apps/tester" || path.startsWith("/apps/tester/"); }

  async handle(p: Principal, method: string, path: string, body: Record<string, unknown>): Promise<SetupAnswer> {
    const key = this.o.keyFor(p);
    const read = method === "GET";
    if (!read && method !== "POST") return { status: 405, body: { error: "method not allowed" } };
    if (!key) return read ? { status: 200, body: { needed: false, tester: false, items: [] } } : { status: 403, body: { error: SIGN_IN } };
    if (path === "/apps/setup") {
      return read ? this.call(key, "GET", "/onboarding/setup?app=daebot") : this.call(key, "POST", "/onboarding/setup", { ...body, app: "daebot" }, 45_000);
    }
    if (path === "/apps/tester" && read) {
      const r = await this.call(key, "GET", "/tester-account/me");
      if (r.status !== 200 || r.body.tester !== true) return { status: 200, body: { tester: false } };
      const cleared = await this.apply(p.id, String(r.body.reset_at ?? ""));
      return { status: 200, body: { tester: true, username: r.body.username, hello: r.body.hello, cleared } };
    }
    if (path === "/apps/tester/feedback") {
      return read ? this.call(key, "GET", "/tester-account/feedback") : this.call(key, "POST", "/tester-account/feedback", { ...body, app: "Daebot" }, 45_000);
    }
    if (path === "/apps/tester/reset" && !read) {
      const r = await this.call(key, "POST", "/tester-account/reset", { confirm: body.confirm }, 90_000);
      if (r.status === 200) await this.apply(p.id, String(r.body.reset_at ?? new Date().toISOString()));
      return r;
    }
    return { status: 404, body: { error: "not found" } };
  }
}
