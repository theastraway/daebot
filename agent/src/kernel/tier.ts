import type { Gate, Tool, ToolClass } from "../types.ts";
import { effectiveClass } from "../tool-class.ts";
import { coderAllows } from "./coder.ts";
import { isOwnMailTool } from "../mail/send-email.ts";
import type { CoderGrant } from "./coder.ts";

// Identity tiers. "public": read-only, no shell. "staff": read + local write, nothing that reaches a third party,
// is irreversible or publishes. "admin" (or no identity): everything.
export type Tier = "public" | "staff" | "admin";

const CLASSES: Record<Tier, ToolClass[] | undefined> = {
  public: ["read"],
  staff: ["read", "write"],
  admin: undefined,
};

export function parseTier(identity: string | undefined | null): Tier {
  if (identity === undefined || identity === null || identity === "") return "admin";
  const v = String(identity).trim().toLowerCase();
  if (v === "admin") return "admin";
  if (v === "staff") return "staff";
  return "public"; // unknown identities fail closed
}

export function tierAllows(tier: Tier, tool: Pick<Tool, "spec" | "class" | "classFor" | "mcp">, args?: Record<string, unknown>, coder?: CoderGrant): boolean {
  const allowed = CLASSES[tier];
  if (!allowed) return true;
  // Per-user coder grant (DAEBOT_CODERS): a staff user may run the listed GitHub write tools, only on repos matching their own globs.
  if (tier === "staff" && coder && tool.mcp && coderAllows(coder, tool, args)) return true;
  // mind_sessions: the user's own Agent Sessions (their Grok bots). Reads are plain reads; a reply is outward but stays inside the user's own MIND,
  // and the tool itself refuses any session the user does not own. The confirmation gate still asks before every reply.
  if (tool.spec.name === "mind_sessions") return tier === "staff"; // a public identity never reads the owner's agent sessions
  if (tier === "public" && (tool.spec.name === "bash" || tool.spec.name === "process" || tool.spec.name === "terminal" || tool.spec.name === "simulator" || tool.spec.name === "browser" || tool.spec.name === "decide" || tool.spec.name === "advisor" || tool.spec.name === "studio_counter" || tool.spec.name === "studio_pipeline" || tool.spec.name === "studio_build" || tool.spec.name === "studio_edit")) return false; // decide and advisor spend money; simulator is the owner's Mac
  // send_email sends only as the signed-in user (their own MIND mailbox, their own Resend connection, their own computer), never as anyone
  // else, so a staff user (every hosted account that is not an admin) may send their own email. The danger gate still asks before every
  // send with the exact recipients and text, and the permission rules and blocked domains still apply.
  if (tier === "staff" && tool.spec.name === "send_email" && isOwnMailTool(tool)) return true;
  // A public identity (a stranger talking to a bot) never reads the owner's invoices or MIND apps, and never opens a file from the owner's computer.
  if (tier === "public" && (tool.spec.name === "mind_invoices" || tool.spec.name === "mind_app" || tool.spec.name === "canvas_open")) return false;
  // mind_invoices sends and deletes only the signed-in user's OWN invoices, with their own MIND key; the danger gate still asks every time.
  if (tier === "staff" && (tool.spec.name === "mind_invoices" || tool.spec.name === "mind_app")) return true;
  // bot_manage deletes only the user's OWN bot (local, their own data) and always asks first (irreversible class), so staff may reach it.
  if (tier === "staff" && tool.spec.name === "bot_manage") return true;
  // With no args (listing) judge by the loosest class the tool can take: static class, then classFor({}) is not trusted.
  return allowed.includes(args === undefined ? tool.class : effectiveClass(tool, args));
}

export function createTierGate(tier: Tier, coder?: CoderGrant): Gate {
  return {
    name: "tier",
    preTool(_s, call, tool) {
      if (tierAllows(tier, tool, call.args, coder)) return undefined;
      return { gate: "tier", action: "block", reason: `${call.name} is not available to ${tier} identities` };
    },
  };
}
