// The Workspace's Workflows tab (web/workflows.js) and workflow webhooks. Every /ws/workflows route works on the SIGNED-IN user's own
// workflow workspace (their runtime's WorkflowService, keyed to their MIND account): there is no route that names another account.
//
// Routes (signed in):
//   GET    /ws/workflows                          list + plan caps + usage + node catalog + templates
//   POST   /ws/workflows                          {workflow} | {from_template, name?}   create (or replace by name)
//   GET    /ws/workflows/wf/:name                 one workflow (definition laid out for the canvas, sensitive steps, approval hash, runs)
//   PUT    /ws/workflows/wf/:name                 {workflow}  save edits (a rename removes the old name)
//   DELETE /ws/workflows/wf/:name
//   POST   /ws/workflows/wf/:name/run             {input?}
//   POST   /ws/workflows/wf/:name/approve         {hash}   the user's own yes to the sensitive steps exactly as shown (hash must match)
//   POST   /ws/workflows/wf/:name/revoke
//   POST   /ws/workflows/wf/:name/enable          {on: boolean}
//   GET    /ws/workflows/runs/:id
//   GET    /ws/workflows/credentials              names only
//   PUT    /ws/workflows/credentials/:name        {value}   sealed at rest; never returned
//   DELETE /ws/workflows/credentials/:name
// Webhook (no sign-in, before the cookie checks): POST /hooks/wf/<wf id>/<secret>  -> 202, the run goes on in the background.
import type { IncomingMessage, ServerResponse } from "node:http";
import { NODE_TYPES } from "../workflows/model.ts";
import { WorkflowError, hookSecretMatches, type WorkflowHub } from "../workflows/store.ts";
import type { WorkflowService } from "../workflows/service.ts";
import { TEMPLATES } from "../workflows/templates.ts";
import { TurnRateLimiter } from "./agent-api.ts";

type Json = Record<string, unknown>;
export interface WorkflowsApiDeps {
  service?: WorkflowService;
  readJson(req: IncomingMessage): Promise<Json>;
  sendJson(res: ServerResponse, status: number, body: unknown): void;
}

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const errOf = (e: unknown): string => String((e as Error)?.message ?? e).split("\n")[0].slice(0, 300);

export function createWorkflowsApi(d: WorkflowsApiDeps) {
  const { sendJson } = d;
  return {
    async handle(req: IncomingMessage, res: ServerResponse, path: string, method: string): Promise<boolean> {
      if (path !== "/ws/workflows" && !path.startsWith("/ws/workflows/")) return false;
      const svc = d.service;
      if (!svc) { sendJson(res, 404, { error: "Workflows are not available here." }); return true; }
      const sub = path.slice("/ws/workflows".length).split("/").filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return "\u0000"; } });
      const body = async (): Promise<Json> => (method === "GET" || method === "DELETE" ? {} : await d.readJson(req).catch(() => ({})));
      try {
        if (sub.length === 0) {
          if (method === "GET") {
            sendJson(res, 200, {
              workflows: svc.list(), caps: await svc.caps(), usage: svc.usage(), credentialsEnabled: svc.credentialsEnabled,
              nodeTypes: NODE_TYPES, templates: svc.templates(),
            });
            return true;
          }
          if (method === "POST") {
            const b = await body();
            let raw = b.workflow;
            if (!raw && typeof b.from_template === "string") {
              const t = TEMPLATES.find((x) => x.name === b.from_template);
              if (!t) { sendJson(res, 400, { error: "no such template" }); return true; }
              raw = { ...structuredClone(t), ...(typeof b.name === "string" && b.name.trim() ? { name: b.name.trim().toLowerCase() } : {}) };
            }
            const r = await svc.save(raw);
            if (!r.ok) { sendJson(res, 400, { error: r.errors.join("; "), errors: r.errors }); return true; }
            sendJson(res, r.created ? 201 : 200, { workflow: r.view, created: r.created });
            return true;
          }
        }
        if (sub[0] === "wf" && sub[1] && NAME_RE.test(sub[1])) {
          const name = sub[1];
          if (sub.length === 2) {
            if (method === "GET") {
              const g = svc.get(name);
              if (!g) { sendJson(res, 404, { error: "no such workflow" }); return true; }
              sendJson(res, 200, { ...g, runs: svc.runs(name, 15) });
              return true;
            }
            if (method === "PUT") {
              const b = await body();
              const r = await svc.save(b.workflow);
              if (!r.ok) { sendJson(res, 400, { error: r.errors.join("; "), errors: r.errors }); return true; }
              if (r.view.name !== name && r.created) await svc.remove(name); // renamed in the editor
              sendJson(res, 200, { workflow: r.view, approvalVoided: r.approvalVoided });
              return true;
            }
            if (method === "DELETE") { sendJson(res, (await svc.remove(name)) ? 200 : 404, { ok: true }); return true; }
          }
          if (sub.length === 3 && method === "POST") {
            const b = await body();
            if (sub[2] === "run") {
              if (!svc.get(name)) { sendJson(res, 404, { error: "no such workflow" }); return true; }
              const ac = new AbortController();
              res.on("close", () => { if (!res.writableEnded) ac.abort(); });
              const r = await svc.run(name, { source: "manual", input: b.input ?? null, signal: ac.signal });
              sendJson(res, 200, { run: r });
              return true;
            }
            if (sub[2] === "approve") {
              if (typeof b.hash !== "string") { sendJson(res, 400, { error: "approve needs the hash of what you reviewed" }); return true; }
              sendJson(res, 200, { workflow: await svc.approve(name, b.hash) });
              return true;
            }
            if (sub[2] === "revoke") { sendJson(res, 200, { workflow: await svc.revoke(name) }); return true; }
            if (sub[2] === "enable") { sendJson(res, 200, { workflow: await svc.setEnabled(name, b.on === true) }); return true; }
          }
        }
        if (sub[0] === "runs" && sub[1] && sub.length === 2 && method === "GET") {
          const r = svc.runRecord(sub[1]);
          sendJson(res, r ? 200 : 404, r ? { run: r } : { error: "no such run" });
          return true;
        }
        if (sub[0] === "credentials") {
          if (sub.length === 1 && method === "GET") { sendJson(res, 200, { credentials: svc.credentials(), enabled: svc.credentialsEnabled }); return true; }
          if (sub.length === 2 && /^[a-z][a-z0-9_]{0,31}$/.test(sub[1])) {
            if (method === "PUT") { const b = await body(); await svc.setCredential(sub[1], typeof b.value === "string" ? b.value : ""); sendJson(res, 200, { ok: true }); return true; }
            if (method === "DELETE") { sendJson(res, (await svc.deleteCredential(sub[1])) ? 200 : 404, { ok: true }); return true; }
          }
        }
        sendJson(res, 404, { error: "not found" });
        return true;
      } catch (e) {
        sendJson(res, e instanceof WorkflowError ? 409 : 500, { error: errOf(e) });
        return true;
      }
    },
  };
}

export const WEBHOOK_MAX_BODY = 64 * 1024;
export const HOOK_RE = /^\/hooks\/wf\/(wf_[0-9a-f]{12})\/([A-Za-z0-9_-]{16,64})$/;

export interface WorkflowHookDeps {
  hub: () => WorkflowHub | undefined;
  serviceFor: (owner: string) => WorkflowService | undefined;
  readBody(req: IncomingMessage, limit: number): Promise<Buffer>;
  sendJson(res: ServerResponse, status: number, body: unknown): void;
  clientIp(req: IncomingMessage): string;
  log?: (line: string) => void;
}

/** POST /hooks/wf/<id>/<secret>: authenticated by the secret alone (a service calling in has no login). Unknown id, wrong secret and a
 *  disabled workflow all answer 404. Per-address and per-workflow rate limits; 64 KB body; the run is the owner's, under their caps. */
export function createWorkflowHooks(d: WorkflowHookDeps) {
  const ipLimit = new TurnRateLimiter({ max: 60, windowMs: 60_000 });
  const wfLimit = new TurnRateLimiter({ max: 30, windowMs: 60_000 });
  return async function hook(req: IncomingMessage, res: ServerResponse, id: string, secret: string): Promise<void> {
    if ((req.method ?? "GET") !== "POST") return d.sendJson(res, 405, { error: "use POST" });
    const wait = ipLimit.take(d.clientIp(req));
    if (wait > 0) { res.setHeader("retry-after", String(wait)); return d.sendJson(res, 429, { error: "too many requests" }); }
    const hit = d.hub()?.findHook(id);
    if (!hit || !hit.wf.enabled || hit.wf.def.trigger.type !== "webhook" || !hookSecretMatches(hit.wf.hookSecret, secret)) return d.sendJson(res, 404, { error: "not found" });
    const w2 = wfLimit.take(id);
    if (w2 > 0) { res.setHeader("retry-after", String(w2)); return d.sendJson(res, 429, { error: "this workflow is being called too fast" }); }
    if (Number(req.headers["content-length"] ?? 0) > WEBHOOK_MAX_BODY) return d.sendJson(res, 413, { error: "body too large (64 KB max)" });
    let raw: Buffer;
    try { raw = await d.readBody(req, WEBHOOK_MAX_BODY); } catch { return d.sendJson(res, 413, { error: "body too large (64 KB max)" }); }
    const text = raw.toString("utf8");
    let input: unknown = text;
    try { input = text.trim() ? JSON.parse(text) : null; } catch { /* plain text body */ }
    const svc = d.serviceFor(hit.owner);
    if (!svc) return d.sendJson(res, 404, { error: "not found" });
    const name = hit.wf.def.name;
    void svc.run(name, { source: "webhook", input }).catch((e) => d.log?.(`workflows: webhook ${id} did not run: ${errOf(e)}`));
    return d.sendJson(res, 202, { ok: true, status: "started" });
  };
}
