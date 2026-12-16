// Local-only routes for Hands (see hands/service.ts). The hosted deployment never mounts them (404).
//   GET  /hands/state        settings, permissions, the current task
//   PUT  /hands/settings     {on?, consent?, mode?, talk?, model?}
//   POST /hands/say          {text, final, id?, pid?, mode?}
//   POST /hands/stop | /hands/resume | /hands/answer {id, value} | /hands/permissions {ask?}
//   GET  /hands/apps
import type { IncomingMessage, ServerResponse } from "node:http";
import { HandsFailure } from "../hands/helper.ts";
import type { HandsService } from "../hands/service.ts";

export interface HandsApiDeps { readJson(req: IncomingMessage): Promise<Record<string, unknown>>; sendJson(res: ServerResponse, status: number, body: unknown): void }
const ASKABLE = ["accessibility", "screenRecording", "microphone", "speech"];

export async function handsApi(req: IncomingMessage, res: ServerResponse, path: string, method: string, hands: HandsService | undefined, d: HandsApiDeps): Promise<void> {
  if (!hands) return d.sendJson(res, 404, { error: "not found" });
  const want = path === "/hands/settings" ? "PUT" : path === "/hands/state" || path === "/hands/apps" ? "GET" : "POST";
  if (method !== want) return d.sendJson(res, 405, { error: "method not allowed" });
  try {
    const b = want === "GET" ? {} : await d.readJson(req).catch(() => ({}) as Record<string, unknown>);
    switch (path) {
      case "/hands/state": break;
      case "/hands/settings": await hands.set(b); break;
      case "/hands/say": {
        if (typeof b.text !== "string" || !b.text.trim()) return d.sendJson(res, 400, { error: "Say what to do." });
        const id = await hands.say(b.text, { final: b.final !== false, ...(typeof b.id === "string" ? { id: b.id } : {}), ...(Number.isInteger(b.pid) ? { pid: b.pid as number } : {}), ...(typeof b.mode === "string" ? { mode: b.mode } : {}) });
        return d.sendJson(res, 200, { id, ...hands.state() });
      }
      case "/hands/stop": await hands.stop(); break;
      case "/hands/resume": await hands.resume(); break;
      case "/hands/answer": if (typeof b.id !== "string" || typeof b.value !== "string" || !hands.answer(b.id, b.value)) return d.sendJson(res, 409, { error: "That question is no longer open." }); break;
      case "/hands/permissions": await hands.permissions(typeof b.ask === "string" && ASKABLE.includes(b.ask) ? b.ask : undefined); break;
      case "/hands/apps": return d.sendJson(res, 200, { apps: await hands.apps() });
      default: return d.sendJson(res, 404, { error: "not found" });
    }
    return d.sendJson(res, 200, hands.state());
  } catch (e) {
    return d.sendJson(res, e instanceof HandsFailure && (e.code === "off" || e.code === "consent") ? 409 : 500, { error: e instanceof Error ? e.message : String(e), ...(e instanceof HandsFailure ? { code: e.code } : {}) });
  }
}
