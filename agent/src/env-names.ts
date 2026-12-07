// Environment variable names. Every setting is DAEBOT_<NAME>. Before the rename the same settings were read from the retired product
// name's prefix, and existing installs (terminal setups, shell profiles, the Render services) may still set only that. So every read
// goes through envOf(): the DAEBOT_ name wins, the legacy name is the fallback. Code that SETS a variable for itself or a child sets
// the DAEBOT_ name only (envName). The desktop app (plain .mjs) has a mirror: desktop/src/lib/env-names.mjs.

/** The new prefix. */
export const ENV_PREFIX = "DAEBOT_";
/** The retired prefix, read only as a fallback. Do not set it anywhere and do not add new reads of it except through envOf(). */
export const LEGACY_ENV_PREFIX = "MINDCLAW_";

type Env = Record<string, string | undefined>;

/** "MODEL" -> "DAEBOT_MODEL": the name to set and to document. */
export const envName = (name: string): string => ENV_PREFIX + name;

/** "MODEL" -> the retired name, for messages and tests that prove the fallback. */
export const legacyEnvName = (name: string): string => LEGACY_ENV_PREFIX + name;

/**
 * The value of a setting: DAEBOT_<name> when it holds a non-blank value, else the legacy name when that is set, else DAEBOT_<name> as it
 * is (blank or undefined). A blank new name never hides a real legacy value (a half-renamed host keeps its old setting).
 */
export function envOf(env: Env, name: string): string | undefined {
  const v = env[ENV_PREFIX + name];
  if (v !== undefined && v.trim() !== "") return v;
  const legacy = env[LEGACY_ENV_PREFIX + name];
  return legacy !== undefined ? legacy : v;
}

/** True when neither name carries a non-blank value. */
export const envUnset = (env: Env, name: string): boolean => (envOf(env, name) ?? "").trim() === "";
