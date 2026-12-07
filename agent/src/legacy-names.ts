// Values from before the rename that OTHER systems still key on. They stay as values (changing one breaks live users), but they live
// here, named for what they are, and nowhere else. Environment variables have their own fallback helper: env-names.ts.

/**
 * The `runtime` Daebot sends when it opens a MIND Agent Session. MIND's backend (MINDapp services/agent_sessions.py and its session
 * reply path) recognises Daebot's sessions by this exact value, and MIND files sessions under "<runtime>@<device>". Changing it breaks
 * Daebot session replies, so it stays until MIND accepts a new value.
 */
export const MIND_RUNTIME_KEY = "mindclaw";

/**
 * Signing inputs of the hosted sign-in session token (HMAC over "<prefix><uid>:<expiry>", or "<prefix><expiry>" for the owner code).
 * Every cookie already issued was signed with these, so changing them would sign every user out. They are internal strings, never shown.
 */
export const SESSION_HMAC_PREFIX_V2 = "mindclaw-session-v2:";
export const SESSION_HMAC_PREFIX_V1 = "mindclaw-session:";

/** The webhook channel's old secret header. Accepted alongside x-daebot-secret so existing senders keep working. */
export const LEGACY_WEBHOOK_SECRET_HEADER = "x-mindclaw-secret";
