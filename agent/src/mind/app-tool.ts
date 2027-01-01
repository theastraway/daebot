// mind_app: every MIND app and tool, from MIND's own MCP server, live. Daebot's MIND tools were written by hand one at a time, so any app
// nobody had wired (invoices, sign, sheets, money, budget, books, forms, timer: 33 of 49 on Jan 1 2027) did not exist for it, and a new one
// in MIND never would. This reads the tool list from MIND (POST /mcp, the signed-in user's own key), so what MIND has, Daebot has.
//
// One tool, not 49: their schemas are about 40,000 tokens. The names are always in view; describe returns one tool's full instructions.
// The tools Daebot has of its own (with owner checks, mail routing, screening) stay the way in for those; this points at them.
// Classes: by action, failing closed. Reads never ask; changes inside the user's own MIND are writes; whatever reaches another person, costs
// money or is not recognised is outward, and deletes are irreversible, so both ask the user first.
import type { Tool, ToolClass } from "../types.ts";
import { McpHttpClient } from "../mcp/client.ts";
import { quoteUntrusted } from "../tools/untrusted.ts";
import { fail } from "../tools/util.ts";

export interface McpToolInfo { name: string; description?: string; inputSchema?: Record<string, any>; annotations?: { title?: string; readOnlyHint?: boolean } }

/** MIND tools Daebot has its own version of -> what to call instead. */
export const NATIVE: Record<string, string> = {
  mind_query: "mind_query", mind_context: "mind_context", mind_remember: "mind_remember", mind_folders: "mind_folders_read or mind_folders", mind_life: "mind_life or mind_life_write",
  mind_tasks: "mind_tasks or mind_tasks_write", mind_todos: "mind_todos or mind_todos_write", mind_crm: "mind_crm or mind_crm_write", mind_checklists: "mind_checklists or mind_checklists_write",
  mind_sense: "mind_sense", mind_profile: "mind_profile", mind_sessions: "mind_sessions", mind_social: "mind_social", mind_email: "mind_mail or send_email",
  mind_invoices: "mind_invoices", mind_mindmap: "mind_maps",
};
/** What is offered before MIND's live list has been read once (and if it cannot be). */
const SEED: [string, string][] = [
  ["mind_sign", "e-signature envelopes"], ["mind_sheets", "tables and rows"], ["mind_books", "accounting"], ["mind_moneymind", "personal finance"], ["mind_budget", "13-week cash flow"],
  ["mind_projects", "projects"], ["mind_workspaces", "workspaces and members"], ["mind_focuses", "focuses"], ["mind_forms", "forms and submissions"], ["mind_timer", "time tracking"],
  ["mind_automate", "automations"], ["mind_agents", "agent fleet"], ["mind_share", "share documents"], ["mind_featured", "ask public MINDs"], ["mind_library", "books and authors"],
  ["mind_research", "web research"], ["mind_insights", "insights"], ["mind_notify", "notifications"], ["mind_graph", "knowledge graph stats"], ["mind_trader", "trader forecasts and journal"],
  ["mind_social_analytics", "social and YouTube analytics"], ["mind_personas", "AI personas"], ["mind_tickets", "support tickets"], ["mind_accounts", "accounts and members"], ["mind_osint", "OSINT"],
  ["mind_train", "train MIND by interview"], ["mind_folder_routes", "folder routing"], ["mind_folder_suggest", "suggest a folder"], ["mind_list_templates", "templates"], ["mind_get_template", "one template"],
  ["mind_save_typed", "save a typed document"], ["mind_bootstrap_templates", "seed templates"], ["mind_admin", "platform administration"],
];

const READ = /^(?:list|get|search|status|overview|stats|diagnostics|labels|state|signals|timeline|summary|history|health|current|submissions|public_get|members|progress|reports|variance|accounts|bills|invoices|audit|certificate|download_url|export_csv|unread_count|weekly_summary|context|authors|credit|networth|feed|insights|counts|notes|saved|interactions|calibration|candles|cycles|forecasts|forecast_latest|bar_scores|ai_journal|goals|favorites|ask|used_by|probe)$|^(?:list|get|search|yt)_|_(?:list|get|summary|status|config|feed|health|detail|content|companion|accounts|whoami)$/;
/** A changing verb in front wins over a reading word behind it (set_status is not a read). */
const CHANGES = /^(?:set|create|update|add|save|send|link|unlink|import|seed|delete|remove|approve|submit|post|publish|share|grant|run|start)_/;
const GONE = /delete|remove|revoke|void|reset|clear|^unregister|^undo|_undo$|cancel/;
const OUT = /send|invite|share|publish|grant|transfer|reply|negotiate|generate|variants|member|investigate|monitor|register|^run_now$|_credits$|_tier$|create_user/;
const WRITE = /^(?:create|update|set|save|add|start|stop|pause|resume|complete|reopen|assign|toggle|mark|move|rename|view|feedback|chat|note|star|like|unsave|setup|fields|log_activity|apply_recommended|comment|resolve|switch|analyze|heartbeat)|_(?:create|update|set|add|save|split|reorder|restore|manual|snapshot|accept|forward|goals|cells|rows|quarter)$|^(?:roll|autofill|build)_/;
/** Whole tools whose changes reach past the user's own MIND, or spend money, whatever the verb. */
const OUTWARD_TOOLS = new Set(["mind_admin", "mind_accounts", "mind_osint", "mind_personas", "mind_automate", "mind_share", "mind_research", "mind_agents", "mind_tickets"]);
const READ_TOOLS = new Set(["mind_folder_suggest", "mind_graph", "mind_list_templates", "mind_get_template", "mind_social_analytics"]);
const WRITE_TOOLS = new Set(["mind_save_typed", "mind_bootstrap_templates"]);

const toolArg = (a: Record<string, unknown> | undefined): string => { const t = String(a?.tool ?? "").trim().toLowerCase(); return !t || t.startsWith("mind_") ? t : `mind_${t}`; };
const inner = (a: Record<string, unknown> | undefined): Record<string, unknown> => (a?.args && typeof a.args === "object" && !Array.isArray(a.args) ? (a.args as Record<string, unknown>) : {});

export function appClass(a: Record<string, unknown> | undefined): ToolClass {
  const tool = toolArg(a);
  if (!tool || a?.describe === true || NATIVE[tool]) return "read"; // the list, one tool's instructions, or a pointer to the native tool
  const act = String(inner(a).action ?? "").trim().toLowerCase();
  if (!act) return READ_TOOLS.has(tool) ? "read" : WRITE_TOOLS.has(tool) ? "write" : a?.args === undefined ? "read" : "outward";
  if (READ.test(act) && !CHANGES.test(act)) return "read";
  if (GONE.test(act)) return "irreversible";
  if (OUT.test(act) || OUTWARD_TOOLS.has(tool)) return "outward";
  return WRITE.test(act) ? "write" : "outward";
}

export const CATALOG_MS = 10 * 60_000;

export function createMindAppTool(o: { origin: string; key(): string; fetchImpl?: typeof fetch; now?: () => number }): Tool {
  const now = o.now ?? Date.now;
  const headers = (): Record<string, string> => ({ "x-api-key": o.key() });
  const client = (timeoutMs: number) => new McpHttpClient({ name: "mind", url: `${o.origin.replace(/\/+$/, "")}/mcp`, headers: {}, classes: {} }, { fetchImpl: o.fetchImpl, headers, timeoutMs });
  let live: McpToolInfo[] | undefined, at = 0;
  async function catalog(fresh = false): Promise<McpToolInfo[]> {
    if (!live || fresh || now() - at > CATALOG_MS) { live = (await client(30_000).listTools()) as McpToolInfo[]; at = now(); }
    return live;
  }
  const names = (): string => (live ? live.filter((t) => !NATIVE[t.name]).map((t) => `${t.name} (${(t.annotations?.title ?? t.name.slice(5)).slice(0, 50)})`) : SEED.map(([n, d]) => `${n} (${d})`)).join(", ");
  return {
    class: "read",
    classFor: appClass,
    receipt: "mind",
    spec: {
      name: "mind_app",
      get description() {
        return "Every other MIND app and tool, run as the signed-in user: you are already connected, so never say you cannot reach a MIND app and never ask for a key, an id or a link. " +
          `Tools: ${names()}. ` +
          "First call {tool} alone to read that tool's actions and fields, then {tool, args:{action, ...}} to run it. {} lists everything MIND has now. Sending, sharing, spending and deleting ask the user first.";
      },
      parameters: {
        type: "object",
        properties: {
          tool: { type: "string", description: "A MIND tool, e.g. mind_sign" },
          args: { type: "object", description: "That tool's own arguments, including its action", additionalProperties: true },
          describe: { type: "boolean", description: "Return the tool's instructions instead of running it" },
        },
      },
    },
    async run(args) {
      const tool = toolArg(args);
      if (tool && NATIVE[tool]) return fail(`mind_app: you have this one directly. Call ${NATIVE[tool]}.`, { retry: "pointless", next: `call ${NATIVE[tool]}` });
      if (!o.key()) return fail("mind_app: the user is not signed in to MIND here.");
      try {
        let list = await catalog();
        if (!tool) return { ok: true, output: list.map((t) => `- ${t.name}: ${(t.annotations?.title ?? t.description ?? "").slice(0, 80)}${t.inputSchema?.properties?.action?.enum ? ` [${t.inputSchema.properties.action.enum.join(", ")}]` : ""}${NATIVE[t.name] ? ` (call ${NATIVE[t.name]} directly)` : ""}`).join("\n") };
        let t = list.find((x) => x.name === tool);
        if (!t) { list = await catalog(true); t = list.find((x) => x.name === tool); }
        if (!t) return fail(`mind_app: MIND has no tool "${tool.slice(0, 40)}". It has: ${list.map((x) => x.name).join(", ")}`);
        const takesNothing = !Object.keys(t.inputSchema?.properties ?? {}).length;
        if (args.describe === true || (args.args === undefined && !takesNothing)) return { ok: true, output: `${t.name}: ${t.description ?? ""}\nArguments (JSON schema): ${JSON.stringify(t.inputSchema ?? {})}` };
        const r = await client(150_000).callTool(tool, inner(args));
        return r.ok ? { ok: true, output: quoteUntrusted(`MIND ${tool}`, r.output, 24_000) } : fail(`${tool}: ${r.output.slice(0, 1500)}`);
      } catch (e) { return fail(`mind_app ${tool || "list"}: ${String((e as Error)?.message ?? e).split("\n")[0].slice(0, 300)}`, appClass(args) === "read" ? undefined : { retry: "unsafe", next: "read it back before trying again" }); }
    },
  };
}
