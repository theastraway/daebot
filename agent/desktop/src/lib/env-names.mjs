// Plain-JS mirror of agent/src/env-names.ts (the desktop runs .mjs, it cannot import the agent's TypeScript).
// Every setting is DAEBOT_<NAME>; the retired prefix is read only as a fallback for installs that still set it.
// Set variables (for this process or the gateway child) with envName() only.

export const ENV_PREFIX = "DAEBOT_";
/** The retired prefix, read only as a fallback. */
export const LEGACY_ENV_PREFIX = "MINDCLAW_";

/** "MODEL" -> "DAEBOT_MODEL". */
export const envName = (name) => ENV_PREFIX + name;

/** "MODEL" -> the retired name (tests and messages only). */
export const legacyEnvName = (name) => LEGACY_ENV_PREFIX + name;

/** DAEBOT_<name> when it is non-blank, else the legacy name when set, else DAEBOT_<name> as it is (same rule as the agent's envOf). */
export function envOf(env, name) {
  const v = env[ENV_PREFIX + name];
  if (v !== undefined && String(v).trim() !== "") return v;
  const legacy = env[LEGACY_ENV_PREFIX + name];
  return legacy !== undefined ? legacy : v;
}
