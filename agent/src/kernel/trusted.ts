// Trusted actions for headless runs (`daebot run`): a short owner allowlist that lets an unattended run (MiniMe on the Daebot engine) do
// a few outward things without a typed "send it", because nobody is there to type it. Configured by the OWNER, never by the model:
//
//   DAEBOT_TRUSTED_FILE=/path/trusted.json   (MiniMe passes $MINIME_HOME/trusted.json, written by the MIND Mac app's MiniMe Settings)
//   MINIME_TRUSTED='reply_existing_thread,repo_push_own'   (or the same JSON inline)
//
//   { "reply_existing_thread": false, "repo_push_own": false, "mind_todos_write": false, "github_owners": ["acme"] }
//
// Classes (every one off by default; a missing, unreadable or invalid policy turns every class off):
//   reply_existing_thread  mind_mail send, only as a reply (reply_to_message_id) on a thread where EVERY recipient has already written.
//                          A new contact, or a new email that is not a reply, is refused.
//   repo_push_own          git push / gh pr merge in a shell, and GitHub write tools (push files, branches, pull requests, merge), only in a
//                          repository whose GitHub owner is the owner's own account or one of their organisations. Never force, never a
//                          delete, never --admin.
//   mind_todos_write       mind_todos_write (create, update, start, complete, reopen, comment on the owner's MIND to-dos).
//
// With a policy present, a headless run never stops at a "needs your go": an outward call outside these classes is refused for that one
// call and the run carries on, so it saves a draft instead. New contacts, spending, deletes and public posts are never in any class.
// Unset (no policy at all) = exactly today's behaviour. Every trusted action is written to the session as a notice and, with
// DAEBOT_TRUSTED_LOG set, appended to that file as one JSON line.
import { readFileSync, appendFileSync, mkdirSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import type { Tool } from "../types.ts";
import { isGithubHost } from "./coder.ts";

export const TRUSTED_CLASSES = ["reply_existing_thread", "repo_push_own", "mind_todos_write"] as const;
export type TrustedClass = (typeof TRUSTED_CLASSES)[number];

export interface TrustedPolicy {
  on: ReadonlySet<TrustedClass>;
  /** GitHub owners (users or orgs) the owner owns. Empty = ask `gh` at the first push (the signed-in user and the orgs they administer). */
  githubOwners: string[];
  source: string;
  problems: string[];
}

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const isClass = (s: string): s is TrustedClass => (TRUSTED_CLASSES as readonly string[]).includes(s);

/** Parses a policy: a JSON object of class -> true, an object {"trusted":[...]}, or a comma list of class names. Unknown names are reported, never guessed. */
export function parseTrustedPolicy(raw: string, source: string): TrustedPolicy {
  const on = new Set<TrustedClass>();
  const problems: string[] = [];
  const owners: string[] = [];
  const text = String(raw ?? "").trim();
  const addOwner = (v: unknown) => {
    const o = typeof v === "string" ? v.trim().toLowerCase() : "";
    if (OWNER_RE.test(o)) { if (!owners.includes(o)) owners.push(o); } else problems.push(`github_owners: "${String(v).slice(0, 40)}" is not a GitHub owner name`);
  };
  if (text.startsWith("{")) {
    let j: unknown;
    try { j = JSON.parse(text); } catch { return { on, githubOwners: [], source, problems: [`${source} is not valid JSON; every trusted action is off`] }; }
    if (!j || typeof j !== "object" || Array.isArray(j)) return { on, githubOwners: [], source, problems: [`${source} must be a JSON object; every trusted action is off`] };
    const o = j as Record<string, unknown>;
    for (const c of TRUSTED_CLASSES) if (o[c] === true) on.add(c);
    if (Array.isArray(o.trusted)) for (const t of o.trusted) { const s = String(t).trim(); if (isClass(s)) on.add(s); else problems.push(`unknown trusted action "${s.slice(0, 40)}"`); }
    if (Array.isArray(o.github_owners)) for (const g of o.github_owners.slice(0, 50)) addOwner(g);
  } else if (text) {
    for (const part of text.split(/[\s,]+/)) {
      const s = part.trim();
      if (!s || /^(none|off|false|0)$/i.test(s)) continue;
      if (isClass(s)) on.add(s); else problems.push(`unknown trusted action "${s.slice(0, 40)}"`);
    }
  }
  return { on, githubOwners: owners, source, problems };
}

/** The policy for this process, or undefined when the owner set none (then nothing in this file applies). A file that cannot be read turns every class off. */
export function loadTrustedPolicy(env: Record<string, string | undefined> = process.env, read: (p: string) => string = (p) => readFileSync(p, "utf8")): TrustedPolicy | undefined {
  const file = (env.DAEBOT_TRUSTED_FILE ?? "").trim();
  if (file) {
    try { return parseTrustedPolicy(read(file), "DAEBOT_TRUSTED_FILE"); } catch { return { on: new Set(), githubOwners: [], source: "DAEBOT_TRUSTED_FILE", problems: ["DAEBOT_TRUSTED_FILE could not be read; every trusted action is off"] }; }
  }
  const inline = env.MINIME_TRUSTED;
  if (inline !== undefined && inline.trim() !== "") return parseTrustedPolicy(inline, "MINIME_TRUSTED");
  return undefined;
}

// ---------------------------------------------------------------- what a call is

export type TrustedTarget =
  | { cls: "reply_existing_thread" }
  | { cls: "repo_push_own"; via: "github_tool"; owner: unknown; repo: unknown }
  | { cls: "repo_push_own"; via: "shell"; command: string }
  | { cls: "mind_todos_write" };

/** GitHub MCP tools a trusted push may run. No delete, no repository creation, no settings. */
export const TRUSTED_GITHUB_TOOLS: ReadonlySet<string> = new Set([
  "push_files", "create_branch", "create_or_update_file", "create_pull_request", "update_pull_request", "merge_pull_request", "update_pull_request_branch",
]);

// A git push or a gh pr merge anywhere in a command line (git -C dir / -c k=v options allowed between git and push).
const SHELL_PUSH = /\bgit\b(?:\s+(?:-C|-c)\s+\S+|\s+--[a-z-]+=\S+)*\s+push\b/;
const SHELL_MERGE = /\bgh\b(?:\s+(?:-R|--repo)\s+\S+)?\s+pr\s+merge\b/;
export function isShellPush(command: string): boolean { return SHELL_PUSH.test(command) || SHELL_MERGE.test(command); }

const actionOf = (args: Record<string, unknown>): string => (typeof args.action === "string" ? args.action.trim().toLowerCase() : "");

/** Which trusted class would cover this call, or undefined when none could. Decided on the tool's own name and the MCP host the connector reported, never on model text alone. */
export function trustedTarget(tool: Pick<Tool, "spec" | "mcp">, args: Record<string, unknown>): TrustedTarget | undefined {
  const name = tool.spec.name;
  if (name === "mind_mail" && actionOf(args) === "send") return { cls: "reply_existing_thread" };
  // send_email: a send (explicit action) is the same reply class. It is decided on the MIND mailbox route only (see decide below).
  if (name === "send_email" && actionOf(args) === "send") return { cls: "reply_existing_thread" };
  if (name === "mind_todos_write") return { cls: "mind_todos_write" };
  if (tool.mcp && isGithubHost(tool.mcp.host) && TRUSTED_GITHUB_TOOLS.has(tool.mcp.tool)) return { cls: "repo_push_own", via: "github_tool", owner: args.owner, repo: args.repo };
  if (name === "bash" || name === "process" || name === "terminal") {
    const cmd = typeof args.command === "string" ? args.command : typeof args.text === "string" ? args.text : "";
    if (cmd && isShellPush(cmd)) return { cls: "repo_push_own", via: "shell", command: cmd };
  }
  return undefined;
}

// ---------------------------------------------------------------- deciding

export interface TrustedDeps {
  /** One message from the owner's MIND Mail: its thread and sender. Undefined when MIND has no such message. */
  mailMessage(id: string): Promise<{ thread_id?: string; from_email?: string } | undefined>;
  /** Every message on a thread (sender at least). */
  mailThread(threadId: string): Promise<{ from_email?: string }[]>;
  /** The URL of a git remote in a folder, or undefined. */
  gitRemoteUrl(dir: string, remote: string): Promise<string | undefined>;
  /** The GitHub owners the signed-in owner owns (their login + orgs they administer), when the policy names none. */
  ownGithubOwners(): Promise<string[]>;
}

export interface TrustedDecision { cls: TrustedClass; allow: boolean; title: string; reason: string; /** The call itself is incomplete (no recipients, no repo): the model may fix it and call again. */ fixable?: boolean }

const EMAIL_IN = /<?([^\s<>@,;"]+@[^\s<>@,;"]+\.[^\s<>@,;"]+)>?\s*$/;
export function bareAddress(v: unknown): string {
  const m = EMAIL_IN.exec(String(v ?? "").trim());
  return m ? m[1].toLowerCase() : "";
}
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === "string" && v.trim() ? v.split(",") : []).map((s) => s.trim()).filter(Boolean);

/** github.com/<owner>/<repo> from a remote URL (https, ssh, git@), lowercased. Any other host returns undefined. */
export function githubRepoOf(url: string | undefined): { owner: string; repo: string } | undefined {
  const m = /^(?:https?:\/\/(?:[^@/]+@)?|ssh:\/\/git@|git@)github\.com[:/]([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/.exec(String(url ?? "").trim());
  return m ? { owner: m[1].toLowerCase(), repo: m[2].toLowerCase() } : undefined;
}

/** Shell words for one simple command (quotes respected, no expansion). */
function words(seg: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  for (const m of seg.matchAll(re)) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

export interface ShellPushStep { kind: "push" | "merge"; dir: string; remote?: string; repoArg?: string; refusal?: string }

/** Every git push / gh pr merge in a command line, with the folder it runs in. A step the parser cannot read gets a refusal (fail closed). */
export function shellPushSteps(command: string, cwd: string): ShellPushStep[] {
  if (/[`]|\$\(|\beval\b|\bsh\s+-c\b|\bbash\s+-c\b|\bxargs\b/.test(command)) return [{ kind: "push", dir: cwd, refusal: "the push is inside a subshell, eval or xargs, which a trusted push cannot read" }];
  const steps: ShellPushStep[] = [];
  let dir = cwd;
  for (const raw of command.split(/&&|\|\||;|\||\n/)) {
    const w = words(raw.trim());
    if (!w.length) continue;
    if (w[0] === "cd") { if (w[1]) dir = isAbsolute(w[1]) ? w[1] : resolve(dir, w[1].replace(/^~(?=\/|$)/, process.env.HOME ?? "~")); continue; }
    // The trusted class covers the whole command line, so it may hold nothing but cd, git and gh pr steps: no curl, no scripts, no gh api.
    const ghSub = w[0] === "gh" ? w.filter((t, k) => k > 0 && !t.startsWith("-") && !(w[k - 1] === "-R" || w[k - 1] === "--repo"))[0] : undefined;
    if (w[0] !== "git" && ghSub !== "pr") return [{ kind: "push", dir, refusal: `"${w.slice(0, 2).join(" ").slice(0, 40)}" runs in the same command as the push; a trusted push runs only cd, git and gh pr commands` }];
    if (w[0] === "git") {
      let i = 1;
      let here = dir;
      while (i < w.length && w[i].startsWith("-")) {
        if (w[i] === "-C" && w[i + 1]) { here = isAbsolute(w[i + 1]) ? w[i + 1] : resolve(here, w[i + 1]); i += 2; continue; }
        if (w[i] === "-c" && w[i + 1]) { i += 2; continue; }
        i++;
      }
      if (w[i] !== "push") continue;
      const rest = w.slice(i + 1);
      const flags = rest.filter((t) => t.startsWith("-"));
      const pos = rest.filter((t) => !t.startsWith("-"));
      const bad = flags.find((f) => /^(-f|--force.*|--mirror|--delete|-d|--prune|--all|--tags|--no-verify|-n)$/.test(f) || /^-[a-zA-Z]*[fdn][a-zA-Z]*$/.test(f));
      const badRef = pos.slice(1).find((r) => r.startsWith("+") || r.startsWith(":"));
      steps.push({ kind: "push", dir: here, remote: pos[0] ?? "origin", ...(bad ? { refusal: `${bad} is not allowed on a trusted push (never force, never a delete)` } : badRef ? { refusal: `refspec ${badRef} forces or deletes, which a trusted push never does` } : {}) });
      continue;
    }
    if (w[0] === "gh") {
      const ri = w.findIndex((t) => t === "-R" || t === "--repo");
      const repoArg = ri >= 0 ? w[ri + 1] : w.find((t) => t.startsWith("--repo="))?.slice(7);
      const rest = w.filter((_, k) => !(ri >= 0 && (k === ri || k === ri + 1)));
      if (rest[1] !== "pr" || rest[2] !== "merge") continue;
      const bad = rest.find((t) => t === "--admin" || t === "-d" || t === "--delete-branch");
      steps.push({ kind: "merge", dir, ...(repoArg ? { repoArg } : {}), ...(bad ? { refusal: `gh pr merge ${bad} is not allowed on a trusted merge (no admin bypass, no branch delete)` } : {}) });
    }
  }
  if (!steps.length) steps.push({ kind: "push", dir: cwd, refusal: "the push could not be read as a plain git push or gh pr merge" });
  return steps;
}

/**
 * The verdict for one call. Undefined = no trusted class covers this call (the caller applies the normal gates). allow=false carries the
 * plain reason the call was refused; allow=true is a trusted action the caller must log.
 */
export async function decideTrusted(policy: TrustedPolicy, tool: Pick<Tool, "spec" | "mcp">, args: Record<string, unknown>, cwd: string, deps: TrustedDeps): Promise<TrustedDecision | undefined> {
  const t = trustedTarget(tool, args);
  if (!t) return undefined;
  const off = (title: string): TrustedDecision => ({ cls: t.cls, allow: false, title, reason: `the owner has not turned on the "${t.cls}" trusted action for unattended runs` });
  if (t.cls === "mind_todos_write") {
    const title = `MIND to-do ${actionOf(args) || "change"}${typeof args.todo_id === "string" ? ` ${args.todo_id.slice(0, 40)}` : ""}`;
    return policy.on.has("mind_todos_write") ? { cls: t.cls, allow: true, title, reason: "mind_todos_write is on" } : off(title);
  }
  if (t.cls === "reply_existing_thread") {
    const to = list(args.to).map(bareAddress);
    const cc = list(args.cc).map(bareAddress);
    const all = [...to, ...cc];
    const title = `email reply to ${all.join(", ") || "(nobody)"}: ${String(args.subject ?? "").slice(0, 80)}`;
    if (!policy.on.has("reply_existing_thread")) return off(title);
    const refuse = (why: string): TrustedDecision => ({ cls: t.cls, allow: false, title, reason: why });
    if (!all.length || all.some((a) => !a)) return { ...refuse(all.length ? "every recipient must be a plain email address" : "the send names no recipients (to)"), fixable: true };
    const missing = ["subject", "body_text"].filter((k) => typeof args[k] !== "string" || !(args[k] as string).trim());
    if (missing.length) return { ...refuse(`the send has no ${missing.join(" and no ")}`), fixable: true };
    if (tool.spec.name === "send_email") {
      // Only the owner's primary MIND mailbox can be checked against the thread, so a trusted send_email never names another account or
      // route, and never Bccs (a Bcc recipient is a contact nobody on the thread sees).
      const bccs = list(args.bcc).filter(Boolean);
      if (bccs.length) return refuse("a trusted reply never Bccs anyone; save a draft instead");
      const via = typeof args.via === "string" ? args.via.trim().toLowerCase() : "";
      if ((via && via !== "auto" && via !== "mind") || (typeof args.from === "string" && args.from.trim())) return refuse("a trusted reply goes only from the owner's primary mailbox; save a draft for any other account");
    }
    const replyTo = typeof args.reply_to_message_id === "string" ? args.reply_to_message_id.trim() : "";
    if (!replyTo) return refuse("this is a new email, not a reply on an existing thread; a trusted send only replies (save a draft for a new email)");
    const msg = await deps.mailMessage(replyTo).catch(() => undefined);
    if (!msg) return refuse("the message this replies to was not found in the owner's mailbox");
    const thread = (msg.thread_id ?? "").trim();
    const msgs = thread ? await deps.mailThread(thread).catch(() => [] as { from_email?: string }[]) : [];
    const senders = new Set([...msgs, msg].map((m) => bareAddress(m.from_email)).filter(Boolean));
    const fresh = all.filter((a) => !senders.has(a));
    if (fresh.length) return refuse(`${fresh.join(", ")} has not written on this thread (a new contact); a trusted reply only goes to people already on the thread. Save a draft instead`);
    return { cls: t.cls, allow: true, title, reason: `reply on thread ${thread || replyTo} to ${all.join(", ")}, all of whom already wrote on it` };
  }
  // repo_push_own
  let ownersCache: string[] | undefined;
  const owners = async (): Promise<string[]> => {
    if (ownersCache) return ownersCache;
    ownersCache = policy.githubOwners.length ? policy.githubOwners : (await deps.ownGithubOwners().catch(() => [] as string[])).map((o) => o.toLowerCase());
    return ownersCache;
  };
  if (t.via === "github_tool") {
    const owner = typeof t.owner === "string" ? t.owner.trim().toLowerCase() : "";
    const repo = typeof t.repo === "string" ? t.repo.trim().toLowerCase() : "";
    const title = `GitHub ${tool.mcp?.tool ?? tool.spec.name} on ${owner}/${repo}`;
    if (!policy.on.has("repo_push_own")) return off(title);
    if (!OWNER_RE.test(owner) || !/^[a-z0-9._-]{1,100}$/.test(repo)) return { cls: t.cls, allow: false, title, reason: "the call does not name a concrete owner/repo", fixable: true };
    const mine = await owners();
    return mine.includes(owner) ? { cls: t.cls, allow: true, title, reason: `${owner} is one of the owner's own GitHub accounts` } : { cls: t.cls, allow: false, title, reason: `${owner}/${repo} is not in a repository the owner owns (${mine.join(", ") || "no owned GitHub accounts found"})` };
  }
  const title = `shell: ${t.command.replace(/\s+/g, " ").slice(0, 160)}`;
  if (!policy.on.has("repo_push_own")) return off(title);
  const mine = await owners();
  const targets: string[] = [];
  for (const s of shellPushSteps(t.command, cwd)) {
    if (s.refusal) return { cls: t.cls, allow: false, title, reason: s.refusal };
    let gh: { owner: string; repo: string } | undefined;
    if (s.kind === "merge" && s.repoArg) {
      const m = /^([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})$/.exec(s.repoArg);
      gh = m ? { owner: m[1].toLowerCase(), repo: m[2].toLowerCase() } : githubRepoOf(s.repoArg);
    } else {
      const remote = s.kind === "merge" ? "origin" : s.remote ?? "origin";
      const url = /^(https?:|ssh:|git@)/.test(remote) ? remote : await deps.gitRemoteUrl(s.dir, remote).catch(() => undefined);
      gh = githubRepoOf(url);
    }
    if (!gh) return { cls: t.cls, allow: false, title, reason: `could not tell which GitHub repository ${s.kind === "merge" ? "gh pr merge" : "git push"} in ${s.dir} goes to; a trusted push only goes to a known GitHub repo the owner owns` };
    if (!mine.includes(gh.owner)) return { cls: t.cls, allow: false, title, reason: `${gh.owner}/${gh.repo} is not in a repository the owner owns (${mine.join(", ") || "no owned GitHub accounts found"})` };
    targets.push(`${gh.owner}/${gh.repo}`);
  }
  return { cls: t.cls, allow: true, title, reason: `${[...new Set(targets)].join(", ")} ${targets.length > 1 ? "are" : "is"} the owner's own` };
}

/** One JSON line per trusted action (or refusal) in DAEBOT_TRUSTED_LOG, when set. Never throws. Never writes arguments, only the title. */
export function logTrusted(env: Record<string, string | undefined>, entry: { sessionId: string; tool: string; decision: TrustedDecision; at?: number }): void {
  const file = (env.DAEBOT_TRUSTED_LOG ?? "").trim();
  if (!file) return;
  try {
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, JSON.stringify({ at: new Date(entry.at ?? Date.now()).toISOString(), session: entry.sessionId, tool: entry.tool, class: entry.decision.cls, allowed: entry.decision.allow, title: entry.decision.title, reason: entry.decision.reason }) + "\n", { mode: 0o600 });
  } catch { /* logging never blocks a run */ }
}
