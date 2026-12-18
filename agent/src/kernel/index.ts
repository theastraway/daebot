import type { Gate, GateVerdict, Kernel, Tool, ToolCall, TurnState, Violation } from "../types.ts";
import { allowedBeforeBoot, bootGate } from "./boot.ts";
import { dangerGate, grantIfAffirmed } from "./danger.ts";
import { feedGate, publicAllowed } from "./feed.ts";
import { hostedGate } from "./hosted.ts";
import { hostedToolAllowed } from "../hosted.ts";
import { createIsolationGate } from "./isolation.ts";
import { createCoderSafetyGate } from "./coder-safety.ts";
import { createFactGate } from "./fact.ts";
import type { FactGateMode } from "./fact.ts";
import { existsSync } from "node:fs";
import type { IsolationOptions } from "./isolation.ts";
import { createOwnerGate } from "./owner.ts";
import { receiptGate } from "./receipt.ts";
import { repeatSendGate } from "../mail/repeat-send.ts";
import { sourceGate } from "./source.ts";
import { createTierGate, tierAllows } from "./tier.ts";
import type { CoderGrant } from "./coder.ts";
import type { Tier } from "./tier.ts";

export { findClaims, validReceipts } from "./receipt.ts";
export { grantIfAffirmed } from "./danger.ts";
export { callSignature } from "./util.ts";
export { parseTier } from "./tier.ts";
export type { Tier } from "./tier.ts";

const CAP = 1000;

export function createKernel(opts: {
  shadow: boolean;
  enabled: boolean;
  onViolation?: (v: Violation) => void;
  isolation?: IsolationOptions;
  clientNames?: string[];            // optional client registry for the semantic owner check
  tier?: Tier;                       // identity tier; default admin (unrestricted)
  coder?: CoderGrant;                // staff only: the GitHub repos this user may write to (DAEBOT_CODERS)
  hosted?: boolean;                  // public deployment: only web_fetch, view_photo and mind_* tools may run
  fact?: FactGateMode;               // the fact gate (kernel/fact.ts): off (default) | shadow | enforce
  extraGates?: Gate[];               // the eval harness's arms (a placebo gate); never set in production
}): Kernel {
  const log: Violation[] = [];
  const tier: Tier = opts.tier ?? "admin";
  // dangerGate is evaluated last (and only when nothing else refused the call) so a single-use approval is
  // never consumed by a call another gate stops.
  // coder-safety sits before danger: a blocked bypass never consumes an approval, and a protected-config edit asks like an outward action.
  const fact = opts.fact && opts.fact !== "off" ? [createFactGate({ mode: opts.fact, exists: (p) => { try { return existsSync(p); } catch { return false; } } })] : [];
  // The same coder-safety instance checks tool calls and the answer. A preAnswer on it does nothing unless it is in answerGates.
  const coderSafety = createCoderSafetyGate({ cwd: opts.isolation?.cwd });
  // repeat-send sits before danger too: a refused second email never opens a card or consumes an approval.
  const preGates: Gate[] = [...(opts.hosted ? [hostedGate] : []), createTierGate(tier, opts.coder), bootGate, feedGate, createOwnerGate({ clientNames: opts.clientNames }), createIsolationGate(opts.isolation), coderSafety, sourceGate, repeatSendGate, ...fact, ...(opts.extraGates ?? [])];
  const turnGates: Gate[] = [...preGates, dangerGate];
  // The source gate answers first: on a disputed fact, re-reading the source settles the receipts too.
  const answerGates: Gate[] = [coderSafety, sourceGate, receiptGate];
  const enabled = opts.enabled;

  function record(s: TurnState, v: GateVerdict, enforced: boolean): void {
    const viol: Violation = { at: Date.now(), sessionId: s.sessionId, gate: v.gate, action: v.action, reason: v.reason, enforced };
    log.push(viol);
    if (log.length > CAP) log.splice(0, log.length - CAP);
    opts.onViolation?.(viol);
  }

  // Non-allow verdicts are logged; in shadow (state or option) they are returned as "allow".
  function process(s: TurnState, verdicts: (GateVerdict | undefined)[]): GateVerdict[] {
    const out: GateVerdict[] = [];
    const shadow = opts.shadow || s.shadow;
    for (const v of verdicts) {
      if (!v || v.action === "allow") continue;
      // The fact gate in shadow mode logs what it would have refused and lets the call run (its own mode, independent of the kernel's).
      if (shadow || (v.gate === "fact" && opts.fact === "shadow")) {
        record(s, v, false);
        out.push({ gate: v.gate, action: "allow", reason: `[shadow] would ${v.action}: ${v.reason}` });
      } else {
        record(s, v, true);
        out.push(v);
      }
    }
    return out;
  }

  return {
    allowedTools(s: TurnState, all: Tool[]): Tool[] {
      if (!enabled || opts.shadow || s.shadow) return all;
      let tools = all;
      if (opts.hosted) tools = tools.filter((t) => hostedToolAllowed(t.spec.name));
      if (!s.booted) tools = allowedBeforeBoot(tools);
      if (!publicAllowed(s)) tools = tools.filter((t) => t.class !== "public");
      if (tier !== "admin") tools = tools.filter((t) => tierAllows(tier, t, undefined, opts.coder));
      return tools;
    },
    preTurn(s) {
      if (!enabled) return [];
      return process(s, turnGates.map((g) => g.preTurn?.(s)));
    },
    preTool(s, call: ToolCall, tool: Tool) {
      if (!enabled) return [];
      const first = preGates.map((g) => g.preTool?.(s, call, tool));
      const refused = !(opts.shadow || s.shadow) && first.some((v) => v && v.action !== "allow");
      return process(s, refused ? first : [...first, dangerGate.preTool?.(s, call, tool)]);
    },
    preAnswer(s, draft) {
      if (!enabled) return [];
      return process(s, answerGates.map((g) => g.preAnswer?.(s, draft)));
    },
    postTurn(s, finalAnswer) {
      if (!enabled) return;
      for (const g of [...turnGates, ...answerGates]) g.postTurn?.(s, finalAnswer);
    },
    onUserMessage(s, msg) {
      if (!enabled) return;
      grantIfAffirmed(s, msg);
    },
    violations() {
      return log.slice();
    },
  };
}
