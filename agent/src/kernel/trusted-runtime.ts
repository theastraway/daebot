// The real dependencies of kernel/trusted.ts for a headless run: the owner's MIND Mail (their own key), git and the GitHub CLI.
import { execFile } from "node:child_process";
import type { MindClient, Tool } from "../types.ts";
import { decideTrusted, loadTrustedPolicy, logTrusted } from "./trusted.ts";
import type { TrustedDecision, TrustedDeps, TrustedPolicy } from "./trusted.ts";

const run = (file: string, args: string[], cwd?: string): Promise<string | undefined> =>
  new Promise((res) => {
    execFile(file, args, { cwd, timeout: 15_000, maxBuffer: 1 << 20, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GH_PROMPT_DISABLED: "1" } }, (err, out) => res(err ? undefined : String(out).trim()));
  });

const json = (s: string): any => { try { return JSON.parse(s); } catch { return undefined; } };

export function trustedDeps(client: MindClient): TrustedDeps {
  let owners: Promise<string[]> | undefined;
  return {
    async mailMessage(id) {
      const j = json(await client.call("email", { action: "message", message_id: id }));
      return j && typeof j === "object" && j.id ? { thread_id: typeof j.thread_id === "string" ? j.thread_id : undefined, from_email: typeof j.from_email === "string" ? j.from_email : undefined } : undefined;
    },
    async mailThread(threadId) {
      const j = json(await client.call("email", { action: "thread", thread_id: threadId }));
      return Array.isArray(j?.messages) ? j.messages.map((m: any) => ({ from_email: typeof m?.from_email === "string" ? m.from_email : undefined })) : [];
    },
    gitRemoteUrl: (dir, remote) => run("git", ["-C", dir, "remote", "get-url", "--", remote]),
    ownGithubOwners() {
      owners ??= (async () => {
        const login = (await run("gh", ["api", "user", "--jq", ".login"])) ?? "";
        const orgs = (await run("gh", ["api", "user/memberships/orgs", "--paginate", "--jq", '.[] | select(.role=="admin" and .state=="active") | .organization.login'])) ?? "";
        return [login, ...orgs.split(/\s+/)].map((s) => s.trim().toLowerCase()).filter(Boolean);
      })();
      return owners;
    },
  };
}

/** The loop's `trusted` hook for a headless session, or undefined when the owner set no policy (then nothing changes). */
export function headlessTrusted(env: Record<string, string | undefined>, client: MindClient, policy: TrustedPolicy | undefined = loadTrustedPolicy(env)):
  { policy: TrustedPolicy; decide(tool: Tool, args: Record<string, unknown>, cwd: string): Promise<TrustedDecision | undefined>; log(e: { sessionId: string; tool: string; decision: TrustedDecision }): void } | undefined {
  if (!policy) return undefined;
  const deps = trustedDeps(client);
  return { policy, decide: (tool, args, cwd) => decideTrusted(policy, tool, args, cwd, deps), log: (e) => logTrusted(env, e) };
}
