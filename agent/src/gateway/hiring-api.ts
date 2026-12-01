// REST for hiring proposals and ready-made teams, next to /bots (the signed-in owner's own runtime only):
//   GET  /bots/hiring                    every proposal of this owner (pending first, then the recent answers)
//   POST /bots/hiring/:id/approve        makes the bot exactly as proposed (bot_manage create_many, origin "user")
//   POST /bots/hiring/:id/decline {note} declines; the note goes back to the proposer (bot_manage proposals)
//   GET  /bots/teams                     the ready-made teams with their org tree, and which of their slugs exist already
//   POST /bots/teams/:id                 installs a team in one go (create_many: an existing slug is updated, never duplicated)
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Runtime } from "../types.ts";
import { BotError } from "../bots/types.ts";
import { TEAM_TEMPLATES, teamInstallArgs, teamOf, teamPreview } from "../bots/teams.ts";

export interface HiringApiDeps {
  readJson(req: IncomingMessage): Promise<Record<string, unknown>>;
  sendJson(res: ServerResponse, status: number, body: unknown): void;
  /** Bots changed (sync, remote registration, the Studio feed). */
  changed?(): void;
}

type Row = { slug: string; name?: string; status: string; error?: string; routines?: number };
const LIMIT_RE = /Upgrade to add more/;

/** The create_many result, or the tool's own one-line refusal. */
function resultOf(r: { ok: boolean; output: string }): { rows: Row[]; created: number; updated: number; failed: number; error?: string } {
  try {
    const j = JSON.parse(r.output);
    if (j && Array.isArray(j.rows)) return { rows: j.rows, created: j.created | 0, updated: j.updated | 0, failed: j.failed | 0 };
  } catch { /* a plain refusal */ }
  return { rows: [], created: 0, updated: 0, failed: 0, error: r.output.replace(/^bot_manage: /, "").slice(0, 300) };
}

/** true = answered here. */
export async function hiringApi(rt: Runtime, req: IncomingMessage, res: ServerResponse, path: string, method: string, d: HiringApiDeps): Promise<boolean> {
  const hire = /^\/bots\/hiring(?:\/(h_[0-9a-f]{10})\/(approve|decline))?$/.exec(path);
  const teams = /^\/bots\/teams(?:\/([a-z0-9-]{1,40}))?$/.exec(path);
  if (!hire && !teams) return false;
  const bots = rt.bots;
  if (!bots || !rt.botManage || (hire && !rt.hiring)) { d.sendJson(res, 404, { error: "bots are not enabled on this deployment" }); return true; }

  if (teams) {
    if (!teams[1]) {
      if (method !== "GET") { d.sendJson(res, 405, { error: "method not allowed" }); return true; }
      const have = new Set(bots.snapshot().map((b) => b.slug));
      d.sendJson(res, 200, { teams: TEAM_TEMPLATES.map((t) => ({ ...teamPreview(t), existing: t.bots.filter((b) => have.has(b.slug)).map((b) => b.slug) })) });
      return true;
    }
    if (method !== "POST") { d.sendJson(res, 405, { error: "method not allowed" }); return true; }
    const t = teamOf(teams[1]);
    if (!t) { d.sendJson(res, 404, { error: "not_found", message: "no such team" }); return true; }
    const out = resultOf(await rt.botManage(teamInstallArgs(t)));
    if (out.created || out.updated) d.changed?.();
    if (out.error) { d.sendJson(res, 400, { error: "install_failed", message: out.error }); return true; }
    const limited = out.rows.some((x) => x.status === "failed" && LIMIT_RE.test(x.error ?? ""));
    const status = out.created + out.updated === 0 ? (limited ? 402 : 400) : 200;
    d.sendJson(res, status, { team: t.id, name: t.name, created: out.created, updated: out.updated, failed: out.failed, rows: out.rows, ...(status !== 200 ? { error: limited ? "bot_limit" : "install_failed", message: out.rows.find((x) => x.error)?.error ?? "nothing was installed" } : {}), ...(limited && status === 200 ? { note: "Your plan's bot limit stopped part of the team. Upgrade to add the rest." } : {}) });
    return true;
  }

  const hiring = rt.hiring!;
  try {
    if (!hire![1]) {
      if (method !== "GET") { d.sendJson(res, 405, { error: "method not allowed" }); return true; }
      const all = hiring.list();
      d.sendJson(res, 200, { proposals: [...all.filter((p) => p.status === "pending").reverse(), ...all.filter((p) => p.status !== "pending").sort((a, b) => (b.decidedAt ?? 0) - (a.decidedAt ?? 0))] });
      return true;
    }
    if (method !== "POST") { d.sendJson(res, 405, { error: "method not allowed" }); return true; }
    const id = hire![1];
    const p = hiring.get(id);
    if (!p) { d.sendJson(res, 404, { error: "not_found", message: "no such proposal" }); return true; }
    if (p.status !== "pending") { d.sendJson(res, 409, { error: "decided", message: `that proposal was already ${p.status}` }); return true; }
    if (hire![2] === "decline") {
      const b = await d.readJson(req);
      const done = hiring.decide(id, "declined", typeof b.note === "string" ? b.note : undefined);
      d.changed?.();
      d.sendJson(res, 200, { proposal: done });
      return true;
    }
    // Approve: exactly the proposed spec. A manager that is itself still a proposal is approved first, so the line is not lost.
    const to = p.spec.reports_to;
    if (to && to !== "main" && !bots.bySlug(to)) {
      const up = hiring.pendingFor(to);
      if (up) { d.sendJson(res, 409, { error: "manager_pending", message: `Approve ${up.spec.name} first: ${p.spec.name} would report to them.`, manager: up.id }); return true; }
    }
    if (bots.bySlug(p.spec.slug)) { d.sendJson(res, 409, { error: "duplicate", message: `a bot named "${p.spec.slug}" already exists. Decline this proposal, or rename that bot first.` }); return true; }
    const out = resultOf(await rt.botManage({ action: "create_many", bots: [{ ...p.spec }] }));
    const row = out.rows.find((x) => x.slug === p.spec.slug);
    if (!row || row.status !== "created") {
      const msg = row?.error ?? out.error ?? "the bot could not be made";
      d.sendJson(res, LIMIT_RE.test(msg) ? 402 : 400, { error: LIMIT_RE.test(msg) ? "bot_limit" : "approve_failed", message: msg });
      return true;
    }
    const done = hiring.decide(id, "approved");
    d.changed?.();
    const rec = bots.bySlug(p.spec.slug);
    d.sendJson(res, 200, { proposal: done, bot: rec ? { id: rec.id, slug: rec.slug, name: rec.name } : null, ...(row.error ? { warning: row.error } : {}) });
    return true;
  } catch (e) {
    if (e instanceof BotError) { d.sendJson(res, e.status, { error: e.code, message: e.message }); return true; }
    throw e;
  }
}
