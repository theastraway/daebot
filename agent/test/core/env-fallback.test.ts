// The rename fallback: every setting is DAEBOT_<NAME>, and installs that still set the pre-rename name keep working.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { envName, envOf, envUnset, legacyEnvName, LEGACY_ENV_PREFIX } from "../../src/env-names.ts";
import { MIND_RUNTIME_KEY, SESSION_HMAC_PREFIX_V1, SESSION_HMAC_PREFIX_V2 } from "../../src/legacy-names.ts";
import { loadConfig } from "../../src/config.ts";
import { isHostedEnv } from "../../src/hosted.ts";
import { applyDesktopChoice } from "../../src/desktop-settings.ts";
const here = dirname(fileURLToPath(import.meta.url));
const desktop = await import(pathToFileURL(join(here, "../../desktop/src/lib/env-names.mjs")).href);
const { envOf: desktopEnvOf, envName: desktopEnvName, LEGACY_ENV_PREFIX: DESKTOP_LEGACY_PREFIX } = desktop;

const OLD = (n: string) => `MINDCLAW_${n}`;

test("names: DAEBOT_ is the name to set; the legacy prefix is the retired one", () => {
  assert.equal(envName("MODEL"), "DAEBOT_MODEL");
  assert.equal(LEGACY_ENV_PREFIX, "MINDCLAW_");
  assert.equal(legacyEnvName("MODEL"), OLD("MODEL"));
});

test("envOf: the new name wins, the old name is still read, neither is undefined", () => {
  assert.equal(envOf({ DAEBOT_MODEL: "new/m", [OLD("MODEL")]: "old/m" }, "MODEL"), "new/m");
  assert.equal(envOf({ [OLD("MODEL")]: "old/m" }, "MODEL"), "old/m");
  assert.equal(envOf({ DAEBOT_MODEL: "new/m" }, "MODEL"), "new/m");
  assert.equal(envOf({}, "MODEL"), undefined);
  // A blank new name (a half-done rename on a host) never hides a real old value; with nothing else set the blank is returned as is.
  assert.equal(envOf({ DAEBOT_MODEL: "  ", [OLD("MODEL")]: "old/m" }, "MODEL"), "old/m");
  assert.equal(envOf({ DAEBOT_MODEL: "" }, "MODEL"), "");
  assert.equal(envUnset({ [OLD("MODEL")]: "old/m" }, "MODEL"), false);
  assert.equal(envUnset({ DAEBOT_MODEL: " " }, "MODEL"), true);
});

test("the desktop's plain-JS mirror behaves the same", () => {
  assert.equal(DESKTOP_LEGACY_PREFIX, LEGACY_ENV_PREFIX);
  assert.equal(desktopEnvName("KERNEL"), "DAEBOT_KERNEL");
  for (const env of [{ DAEBOT_X: "a", [OLD("X")]: "b" }, { [OLD("X")]: "b" }, { DAEBOT_X: "" , [OLD("X")]: "b" }, { DAEBOT_X: "" }, {}]) {
    assert.equal(desktopEnvOf(env, "X"), envOf(env, "X"), JSON.stringify(env));
  }
});

test("real readers: an install (or Render service) that still sets the old names keeps its settings", () => {
  const none = join("/nonexistent", "config.json");
  const old = loadConfig({ [OLD("CONFIG")]: none, [OLD("MODEL")]: "old/m", [OLD("SHADOW")]: "1", [OLD("KERNEL")]: "0", [OLD("MAX_TOOL_ROUNDS")]: "4" });
  assert.equal(old.models.default, "old/m");
  assert.equal(old.shadow, true);
  assert.equal(old.kernel, false);
  assert.equal(old.maxToolRoundsPerTurn, 4);
  const both = loadConfig({ DAEBOT_CONFIG: none, DAEBOT_MODEL: "new/m", [OLD("MODEL")]: "old/m" });
  assert.equal(both.models.default, "new/m");
  assert.equal(isHostedEnv({ [OLD("HOSTED")]: "1" }, []), true);
  assert.equal(isHostedEnv({ DAEBOT_HOSTED: "1" }, []), true);
});

test("setters write the DAEBOT_ name and treat an old name as already set", () => {
  const env: NodeJS.ProcessEnv = { [OLD("CONFIG")]: "/nonexistent/config.json" };
  assert.deepEqual(applyDesktopChoice(env, { model: "ollama/llama3.1", devSetup: true }), ["DAEBOT_MODEL"]);
  assert.equal(env.DAEBOT_MODEL, "ollama/llama3.1");
  assert.equal(env[OLD("MODEL")], undefined);
  const pinned: NodeJS.ProcessEnv = { [OLD("MODEL")]: "x/y" };
  assert.deepEqual(applyDesktopChoice(pinned, { model: "ollama/llama3.1", devSetup: true }), []);
  assert.equal(pinned.DAEBOT_MODEL, undefined);
});

test("wire values other systems key on are pinned (changing one breaks live users)", () => {
  assert.equal(MIND_RUNTIME_KEY, "mindclaw", "MIND's agent_sessions backend recognises Daebot sessions by this runtime");
  assert.equal(SESSION_HMAC_PREFIX_V2, "mindclaw-session-v2:", "every issued hosted sign-in cookie was signed with this");
  assert.equal(SESSION_HMAC_PREFIX_V1, "mindclaw-session:");
});
