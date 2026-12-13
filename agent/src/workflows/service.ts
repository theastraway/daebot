// One account's workflow workspace as the rest of Daebot sees it: the Daebot tool (tools/workflow.ts), the Workspace routes
// (gateway/workflows.ts) and the scheduler all go through a WorkflowService built for ONE owner, with that owner's own MIND client.
// Plan caps (workflows, runs per day, the shortest schedule, concurrent runs) come from the account's MIND plan; admins and the
// owner's own companies are uncapped.
import { join } from "node:path";
import type { MindClient } from "../types.ts";
import { approvalHash, parseWorkflow, sensitiveNodes, layout, type WorkflowDef } from "./model.ts";
import { runWorkflow, credentialRefs, type EngineDeps, type RunRecord, type SafeHttp } from "./engine.ts";
import { WorkflowBook, WorkflowError, WorkflowHub, minGapMinutes, type StoredWorkflow } from "./store.ts";
import { TEMPLATES, TEMPLATE_META, applyInputs, templateNamed } from "./templates.ts";
import { describeTiming } from "../routines/clock.ts";

export interface PlanCaps { plan: "free" | "standard" | "unlimited"; maxWorkflows: number; runsPerDay: number; minIntervalMin: number; concurrent: number }
export const CAPS: Record<PlanCaps["plan"], PlanCaps> = {
  free: { plan: "free", maxWorkflows: 5, runsPerDay: 50, minIntervalMin: 60, concurrent: 1 },
  standard: { plan: "standard", maxWorkflows: 25, runsPerDay: 500, minIntervalMin: 5, concurrent: 2 },
  unlimited: { plan: "unlimited", maxWorkflows: 200, runsPerDay: 10_000, minIntervalMin: 1, concurrent: 4 },
};
/** exempt: admins, the owner login and DAEBOT_UNCAPPED_USERS. mindTier: the MIND plan id ("free" = Explorer). */
export function capsFor(o: { exempt?: boolean; mindTier?: string }): PlanCaps {
  if (o.exempt) return CAPS.unlimited;
  if (o.mindTier === "free") return CAPS.free;
  return CAPS.standard;
}

const hubs = new Map<string, WorkflowHub>();
/** The process's hub for a data dir (shared by every runtime and the gateway's scheduler). No dir = an in-memory hub per call. */
export function hubFor(stateDir: string | undefined, secretKey: string | undefined): WorkflowHub {
  if (!stateDir) return new WorkflowHub({ secretKey });
  const dir = join(stateDir, "workflows");
  let h = hubs.get(dir);
  if (!h) { h = new WorkflowHub({ dir, secretKey }); hubs.set(dir, h); }
  return h;
}

const WF_FOLDER = "Daebot Workflows";
const running = new Map<string, number>(); // owner -> runs in flight (process-wide)

export interface ServiceDeps {
  hub: WorkflowHub;
  owner: string;
  mind?: () => MindClient | undefined;
  http?: SafeHttp;
  caps: () => Promise<PlanCaps>;
  now?: () => number;
  engine?: Partial<EngineDeps>;
}

export interface WorkflowView {
  id: string; name: string; description?: string; trigger: WorkflowDef["trigger"]; enabled: boolean; approved: boolean;
  needsApproval: { id: string; type: string; effect: string; label: string }[];
  credentials: string[]; nextDueAt?: number; lastRun?: StoredWorkflow["lastRun"]; webhookPath?: string; nodes: number; updatedAt: number;
  /** The trigger in plain words: "every weekday at 7:30 AM New York", "when its webhook URL is called", "when you press Run". */
  schedule: string;
  /** The MIND apps and connected apps it uses (from its node types), for the "needs" line. */
  uses: string[];
  /** The id of this workflow's living copy in the user's own MIND (a private document), once saved there. */
  mindDocId?: string;
}

/** The private MIND document that holds one workflow: readable by a person, and the full definition as JSON for a restore.
 *  Credentials are never in it ({{creds.x}} placeholders only; the values stay sealed on the Daebot disk). */
export function mindDocOf(def: WorkflowDef): { title: string; content: string } {
  const t = def.trigger;
  const when = t.type === "schedule" ? `on a schedule (${t.cron}, ${t.tz ?? "America/New_York"})` : t.type === "webhook" ? "from a webhook" : "by hand";
  const steps = def.nodes.filter((n) => n.type !== "trigger").map((n, i) => `${i + 1}. ${n.name || n.id} (${n.type})`).join("\n");
  return {
    title: `Daebot workflow ${def.name}`,
    content: [
      `# Daebot workflow: ${def.name}`, "", def.description ?? "", "",
      `Runs ${when}. Built and run by Daebot (Workspace > Workflows). Edits made in Daebot update this document.`, "",
      "## Steps", steps || "(none)", "",
      "## Definition", "```json", JSON.stringify(def, null, 2), "```",
    ].join("\n"),
  };
}

/** A trigger in plain words. */
export function triggerWords(t: WorkflowDef["trigger"]): string {
  if (t.type === "webhook") return "when its webhook URL is called";
  if (t.type === "schedule" && t.cron) return describeTiming(t.cron, t.tz ?? "America/New_York");
  return "when you press Run";
}

/** The apps a workflow uses, from its node types (email, calendar, crm, life, mind, social, todos, automations, web). */
export function usesOf(def: WorkflowDef): string[] {
  const out = new Set<string>();
  for (const n of def.nodes) {
    if (n.type === "mind_email") out.add("email");
    else if (n.type === "mind_life") out.add(String(n.params.action) === "calendar" || String(n.params.action) === "calendar_create" ? "calendar" : "life");
    else if (n.type === "mind_crm") out.add("crm");
    else if (n.type === "mind_social") out.add("social");
    else if (n.type === "mind_todos") out.add("todos");
    else if (n.type === "mind_automate") out.add("automations");
    else if (n.type === "mind_query" || n.type === "mind_remember") out.add("mind");
    else if (n.type === "http_request") out.add("web");
  }
  return [...out];
}

export class WorkflowService {
  readonly owner: string;
  private d: ServiceDeps;
  constructor(d: ServiceDeps) { this.d = d; this.owner = d.owner; }
  private get book(): WorkflowBook { return this.d.hub.book(this.d.owner); }
  /** The process-wide hub (the gateway's scheduler and webhook lookup use it). */
  get hub(): WorkflowHub { return this.d.hub; }
  get credentialsEnabled(): boolean { return this.d.hub.credentialsEnabled; }

  view(w: StoredWorkflow, withSecret = false): WorkflowView {
    const sens = sensitiveNodes(w.def);
    return {
      id: w.id, name: w.def.name, ...(w.def.description ? { description: w.def.description } : {}), trigger: w.def.trigger, enabled: w.enabled,
      approved: this.book.isApproved(w), needsApproval: this.book.isApproved(w) ? [] : sens, credentials: credentialRefs(w.def),
      ...(w.nextDueAt ? { nextDueAt: w.nextDueAt } : {}), ...(w.lastRun ? { lastRun: w.lastRun } : {}),
      ...(withSecret && w.hookSecret ? { webhookPath: `/hooks/wf/${w.id}/${w.hookSecret}` } : {}), nodes: w.def.nodes.length, updatedAt: w.updatedAt,
      ...(w.mindDocId ? { mindDocId: w.mindDocId } : {}),
      schedule: triggerWords(w.def.trigger), uses: usesOf(w.def),
    };
  }
  list(): WorkflowView[] { return this.book.list().map((w) => this.view(w)); }
  get(name: string): { view: WorkflowView; def: WorkflowDef; sensitive: ReturnType<typeof sensitiveNodes>; approvalHash: string } | undefined {
    const w = this.book.get(name);
    return w ? { view: this.view(w, true), def: { ...w.def, nodes: layout(w.def) }, sensitive: sensitiveNodes(w.def), approvalHash: approvalHash(w.def) } : undefined;
  }

  /** Validate and store (create or replace by name). Schedules faster than the plan allows are refused. */
  async save(raw: unknown): Promise<{ ok: true; view: WorkflowView; created: boolean; approvalVoided: boolean } | { ok: false; errors: string[] }> {
    const p = parseWorkflow(raw);
    if (!p.ok) return p;
    const caps = await this.d.caps();
    const t = p.workflow.trigger;
    if (t.type === "schedule" && t.cron) {
      const gap = minGapMinutes(t.cron, t.tz ?? "America/New_York", (this.d.now ?? Date.now)());
      if (gap < caps.minIntervalMin) return { ok: false, errors: [`your plan runs a schedule at most every ${caps.minIntervalMin} minutes; this one runs every ${Math.round(gap)}`] };
    }
    try {
      const r = await this.book.save(p.workflow, { max: caps.maxWorkflows });
      await this.mirror(r.wf);
      return { ok: true, view: this.view(r.wf, true), created: r.created, approvalVoided: r.approvalVoided };
    } catch (e) { return { ok: false, errors: [(e as Error).message] }; }
  }

  async remove(name: string): Promise<boolean> {
    const w = this.book.get(name);
    const doc = w?.mindDocId;
    const ok = await this.book.remove(name);
    const rest = this.d.mind?.()?.rest;
    if (ok && doc && rest) {
      // The MIND copy goes with the workflow (it is Daebot's own mirror document, nothing else points at it).
      try { await rest({ method: "DELETE", path: `/documents/${encodeURIComponent(doc)}`, noRetry: true }, AbortSignal.timeout(15_000)); } catch { /* left in MIND */ }
    }
    return ok;
  }

  /** Keeps the workflow's living copy in the user's own MIND up to date (one document per workflow; MIND versions each edit).
   *  Best effort: a MIND outage never blocks a save, and the next save tries again. */
  private async mirror(w: StoredWorkflow): Promise<void> {
    const rest = this.d.mind?.()?.rest;
    if (!rest) return;
    const doc = mindDocOf(w.def);
    const signal = AbortSignal.timeout(20_000);
    const post = async (folder?: string): Promise<string | undefined> => {
      const j = (await rest({ method: "POST", path: "/documents", body: { ...doc, source: "Daebot Workflows", ...(folder ? { folder } : {}), tags: ["daebot-workflow"] }, noRetry: true, timeoutMs: 20_000 }, signal)) as any;
      const id = j?.id ?? j?.document_id ?? j?.doc_id;
      return id ? String(id) : undefined;
    };
    // Filed in the folder "Daebot Workflows". MIND refuses an unknown folder name (422), so the folder is made once on first use;
    // if that is not possible the copy is filed by MIND itself.
    const create = async (): Promise<string | undefined> => {
      try { return await post(WF_FOLDER); } catch (e) {
        if (!/folder/i.test((e as Error).message)) throw e;
        try { await rest({ method: "POST", path: "/folders", body: { name: WF_FOLDER }, noRetry: true }, signal); return await post(WF_FOLDER); } catch { return post(); }
      }
    };
    try {
      let id: string | undefined;
      if (w.mindDocId) {
        try {
          const j = (await rest({ method: "PATCH", path: `/documents/${encodeURIComponent(w.mindDocId)}`, body: doc, noRetry: true, timeoutMs: 20_000 }, signal)) as any;
          id = String(j?.new_doc_id ?? w.mindDocId);
        } catch (e) {
          if (!/\b404\b|not found/i.test((e as Error).message)) throw e;
          id = await create(); // the copy was deleted in MIND: make a new one
        }
      } else id = await create();
      if (id) await this.book.setMindDoc(w.id, id);
    } catch { /* MIND unreachable: the next save mirrors it */ }
  }

  /** Enabling (schedule / webhook start firing) needs the approval of every sensitive node first. */
  async setEnabled(name: string, on: boolean): Promise<WorkflowView> {
    const w = this.book.get(name);
    if (!w) throw new WorkflowError(`no workflow named ${name}`);
    if (on && w.def.trigger.type === "manual") throw new WorkflowError("a manual workflow has nothing to enable; give it a schedule or webhook trigger, or just run it");
    return this.view(await this.book.setEnabled(name, on), true);
  }

  /** The user's own yes, from the Workspace (never from the model): approves the sensitive nodes exactly as they are now. */
  async approve(name: string, expectHash?: string): Promise<WorkflowView> {
    const w = this.book.get(name);
    if (!w) throw new WorkflowError(`no workflow named ${name}`);
    const sens = sensitiveNodes(w.def);
    if (expectHash !== undefined && approvalHash(w.def) !== expectHash) throw new WorkflowError("the workflow changed while you were looking at it; review it again");
    return this.view(await this.book.approve(name, sens.map((s) => s.id)), true);
  }
  async revoke(name: string): Promise<WorkflowView> {
    const w = this.book.get(name);
    if (!w) throw new WorkflowError(`no workflow named ${name}`);
    w.approval = undefined;
    if (sensitiveNodes(w.def).length) await this.book.setEnabled(name, false); else await this.book.setEnabled(name, w.enabled);
    return this.view(w, true);
  }

  /** One run, now. Quota and concurrency are enforced here for every source (chat, Workspace, schedule, webhook). */
  async run(name: string, o: { source: RunRecord["source"]; input?: unknown; signal?: AbortSignal; def?: WorkflowDef; test?: boolean }): Promise<RunRecord> {
    const caps = await this.d.caps();
    const w = o.def ? undefined : this.book.get(name);
    const def = o.def ?? w?.def;
    if (!def) throw new WorkflowError(`no workflow named ${name}`);
    const approved = w ? this.book.isApproved(w) : sensitiveNodes(def).length === 0;
    const inFlight = running.get(this.owner) ?? 0;
    if (inFlight >= caps.concurrent) throw new WorkflowError(`your plan runs ${caps.concurrent} workflow${caps.concurrent === 1 ? "" : "s"} at a time; wait for the current run to finish`);
    if (!(await this.book.takeRun(caps.runsPerDay))) throw new WorkflowError(`your plan allows ${caps.runsPerDay} workflow runs a day; today's are used up`);
    running.set(this.owner, inFlight + 1);
    try {
      const book = this.book;
      const rec = await runWorkflow(def, {
        mind: this.d.mind?.(), http: this.d.http, credential: async (n) => book.openCredential(n), now: this.d.now, ...this.d.engine,
      }, { source: o.test ? "test" : o.source, input: o.input, approved, signal: o.signal, ...(o.test ? { dryRun: true } : {}) });
      if (w) await book.putRun(rec);
      if (rec.status !== "ok" && rec.status !== "blocked" && (o.source === "schedule" || o.source === "webhook")) void this.alert(def.name, rec);
      return rec;
    } finally {
      const n = (running.get(this.owner) ?? 1) - 1;
      if (n <= 0) running.delete(this.owner); else running.set(this.owner, n);
    }
  }

  /** A failed schedule or webhook run tells the user in their own MIND notifications (once per workflow per day). Best effort. */
  private async alert(name: string, rec: RunRecord): Promise<void> {
    const rest = this.d.mind?.()?.rest;
    if (!rest) return;
    const day = new Date(rec.startedAt).toISOString().slice(0, 10);
    try {
      await rest({ method: "POST", path: "/notifications", body: {
        title: `Workflow ${name} failed`.slice(0, 200),
        message: `Its ${rec.source} run ${rec.status === "timeout" ? "timed out" : "failed"}: ${rec.error ?? "see the run"}. Open Daebot, Workspace > Workflows, to see each step.`.slice(0, 2000),
        type: "agent", source: "Daebot Workflows", dedupe_key: `daebot-wf-fail:${this.owner}:${name}:${day}`,
      }, noRetry: true, timeoutMs: 15_000 }, AbortSignal.timeout(15_000));
    } catch { /* the Workflows tab still shows the failure */ }
  }

  /** "Use this": a template with the user's answers, saved under the name they chose. */
  async saveFromTemplate(template: string, o: { name?: string; inputs?: Record<string, unknown> } = {}): ReturnType<WorkflowService["save"]> {
    const t = templateNamed(template);
    if (!t) return { ok: false, errors: [`no template named ${template}`] };
    const filled = applyInputs(t, o.inputs);
    if (!filled.ok) return { ok: false, errors: [filled.error] };
    return this.save({ ...filled.workflow, ...(o.name && o.name.trim() ? { name: o.name.trim().toLowerCase() } : {}) });
  }

  /** The user's MIND automations (MIND's own scheduled AI tasks, which MIND runs as Daebot turns), read-only, for the Workflows tab. */
  async mindAutomations(signal?: AbortSignal): Promise<{ id: string; name: string; enabled: boolean; schedule: string; lastRunAt?: string; lastStatus?: string; nextRunAt?: string; runs?: number }[]> {
    const mind = this.d.mind?.();
    if (!mind) return [];
    const raw = await mind.call("mind_automate", { action: "list" }, signal);
    let j: any; try { j = JSON.parse(raw); } catch { return []; }
    const arr: any[] = Array.isArray(j) ? j : Array.isArray(j?.automations) ? j.automations : [];
    return arr.slice(0, 100).map((a) => ({
      id: String(a.id ?? ""), name: String(a.display_name || a.name || a.task || "Automation").replace(/\s+/g, " ").slice(0, 120), enabled: !!a.enabled,
      schedule: typeof a.interval === "string" ? a.interval : a.interval ? JSON.stringify(a.interval).slice(0, 60) : "",
      ...(a.last_run_at ? { lastRunAt: String(a.last_run_at) } : {}), ...(a.last_status ? { lastStatus: String(a.last_status) } : {}),
      ...(a.next_run_at ? { nextRunAt: String(a.next_run_at) } : {}), ...(Number.isFinite(a.total_runs) ? { runs: Number(a.total_runs) } : {}),
    })).filter((a) => a.id);
  }

  runs(name?: string, limit?: number): RunRecord[] { return this.book.runs(name, limit); }
  runRecord(id: string): RunRecord | undefined { return this.book.run(id); }
  usage() { return this.book.usage(); }
  credentials() { return this.book.credentialNames(); }
  setCredential(name: string, value: string) { return this.book.setCredential(name, value); }
  deleteCredential(name: string) { return this.book.deleteCredential(name); }
  templates() {
    return TEMPLATES.map((t) => {
      const m = TEMPLATE_META[t.name];
      return {
        name: t.name, title: m?.title ?? t.name, category: m?.category ?? "Other", description: t.description ?? "", trigger: t.trigger.type, schedule: triggerWords(t.trigger),
        nodes: t.nodes.length, sensitive: sensitiveNodes(t).map((s) => s.effect), needs: m?.needs ?? usesOf(t), output: m?.output ?? "", inputs: m?.inputs ?? [],
        ...(m?.sampleInput ? { sampleInput: m.sampleInput } : {}),
        steps: t.nodes.filter((n) => n.type !== "trigger").map((n) => n.name ?? n.id),
      };
    });
  }
  async caps(): Promise<PlanCaps> { return this.d.caps(); }
}
