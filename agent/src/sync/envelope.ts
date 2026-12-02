// The device-to-daebot.live wire envelope. daebot.live sits behind its host's edge firewall (a WAF we do not control), which answers any request
// whose body contains text that looks like an attack (`../../etc/passwd`, `<script>`, SQL) with an HTML "Blocked" page before it reaches us.
// Agent chats carry exactly that kind of text (shell commands, paths, code), so a device sends these bodies gzipped and base64-encoded:
//   {"enc":"gzip+b64","data":"<base64 of the gzipped JSON>"}
// The firewall cannot pattern-match inside it. The server decodes it in one place (the JSON body parser) and still takes the plain shape,
// so older desktops keep working wherever the firewall lets their bodies through.
import { gunzipSync, gzipSync } from "node:zlib";

export const ENVELOPE_ENC = "gzip+b64";
/** Response header by which the server says it decodes the envelope (value: ENVELOPE_ENC). A device envelopes only after it has seen it. */
export const WIRE_HEADER = "x-daebot-wire";

export interface Envelope { enc: typeof ENVELOPE_ENC; data: string }

export class EnvelopeError extends Error {
  /** 400: not a valid envelope. 413: decodes to more than the route takes. */
  status: 400 | 413;
  constructor(status: 400 | 413, message: string) { super(message); this.status = status; }
}

/** The envelope for a JSON-serialisable body. */
export function encodeEnvelope(body: unknown): Envelope {
  return { enc: ENVELOPE_ENC, data: gzipSync(Buffer.from(JSON.stringify(body), "utf8")).toString("base64") };
}

/** An object with exactly `enc` and `data` that names an encoding (a plain body never has that shape). */
export function isEnvelope(v: unknown): v is { enc: unknown; data: unknown } {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const keys = Object.keys(v);
  return keys.length === 2 && "enc" in v && "data" in v && typeof (v as { enc: unknown }).enc === "string";
}

/** The JSON value inside an envelope. `maxBytes` caps the decompressed size (a small body can inflate to gigabytes). */
export function decodeEnvelope(v: { enc: unknown; data: unknown }, maxBytes: number): unknown {
  if (v.enc !== ENVELOPE_ENC) throw new EnvelopeError(400, `unknown body encoding ${JSON.stringify(String(v.enc).slice(0, 40))}`);
  if (typeof v.data !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(v.data)) throw new EnvelopeError(400, "envelope data must be base64");
  let raw: Buffer;
  try {
    raw = gunzipSync(Buffer.from(v.data, "base64"), { maxOutputLength: maxBytes });
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === "ERR_BUFFER_TOO_LARGE" || e instanceof RangeError) throw new EnvelopeError(413, "body too large");
    throw new EnvelopeError(400, "envelope data is not gzip");
  }
  if (raw.length > maxBytes) throw new EnvelopeError(413, "body too large");
  try { return JSON.parse(raw.toString("utf8")); } catch { throw new EnvelopeError(400, "invalid JSON"); }
}

/** Paths whose POST body a device sends enveloped (the routes the server decodes and that carry user or agent text). */
export function envelopeRoute(path: string): boolean {
  const p = path.split("?")[0];
  return p === "/api/sync/sessions" || p === "/api/sync/routines" || p === "/api/sync/bots" || p === "/api/agent/turn" || /^\/api\/sync\/device\/jobs\/[^/]+\/events$/.test(p);
}
