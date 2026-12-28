// Which MIND account a data folder belongs to. The folder remembers the first account it synced with, and sync refuses any other one:
// on Dec 28 2026 the desktop app ran one account's key on another account's folder, and each side's bots and chats were merged into the other.
// daebot.live names the key's account in ACCOUNT_HEADER on every answer to a key; an older server sends none, and then nothing is checked.
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const ACCOUNT_HEADER = "x-daebot-account";

export class WrongAccountError extends Error {
  constructor(folder: string, key: string) {
    super(`Sync is off: this data belongs to ${folder}, but you are signed in as ${key}. Sign in as ${folder}, or switch accounts in Daebot.`);
    this.name = "WrongAccountError";
  }
}

const clean = (v: unknown): string => (typeof v === "string" && v.trim().length <= 200 ? v.replace(/[\u0000-\u001f]/g, "").trim() : "");
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** One per gateway, shared by every client that talks to daebot.live with this folder's key. */
export class FolderAccount {
  private file: string;
  private owner: string;
  private refused?: WrongAccountError;
  /** The server has answered once (with a name, or as an older server without one): requests may go out without asking first. */
  asked = false;
  constructor(file: string) {
    this.file = file;
    let owner = "";
    try { owner = clean((JSON.parse(readFileSync(file, "utf8")) as { username?: unknown })?.username); } catch { /* a folder that never synced */ }
    this.owner = owner;
  }
  get username(): string { return this.owner; }
  /** Throws once the key was seen to belong to someone else (for good: a gateway keeps one key for its whole life). */
  assertOk(): void { if (this.refused) throw this.refused; }
  /** Reads one answer, before its body is used. */
  see(header: string | null | undefined): void {
    let name = "";
    try { name = clean(decodeURIComponent(header ?? "")); } catch { /* not a name */ }
    if (name && this.owner && !same(name, this.owner)) this.refused = new WrongAccountError(this.owner, name);
    this.assertOk();
    if (name && !this.owner) { this.owner = name; this.save(); }
  }
  private save(): void {
    try {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
      const tmp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify({ v: 1, username: this.owner }) + "\n", { mode: 0o600 });
      try { chmodSync(tmp, 0o600); } catch { /* not supported on this filesystem */ }
      renameSync(tmp, this.file);
    } catch { /* a read-only folder: this run still holds the name */ }
  }
}
