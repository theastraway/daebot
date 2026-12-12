import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { dmgSignArgs, updateFeedEntry } from "./notarize-dmg.mjs";

const require = createRequire(import.meta.url);

test("dmgSignArgs: nothing without a kit keychain (electron-builder signs the DMG)", () => {
  assert.equal(dmgSignArgs({}, "/d/Daebot.dmg"), undefined);
});

test("dmgSignArgs: kit keychain signs by pinned hash with --keychain", () => {
  const a = dmgSignArgs({ DAEBOT_SIGN_KEYCHAIN: "/k/kit.keychain-db", DAEBOT_SIGN_HASH: "ABC123" }, "/d/Daebot.dmg");
  assert.deepEqual(a, ["--sign", "ABC123", "--keychain", "/k/kit.keychain-db", "--force", "--timestamp", "/d/Daebot.dmg"]);
});

test("dmgSignArgs: a kit keychain without a pinned hash is refused", () => {
  assert.throws(() => dmgSignArgs({ DAEBOT_SIGN_KEYCHAIN: "/k/kit.keychain-db" }, "/d/Daebot.dmg"), /DAEBOT_SIGN_HASH/);
});

test("electron-builder config: dmg.sign is off when a kit keychain is set, on otherwise", async () => {
  const load = async (env) => {
    const saved = { ...process.env };
    Object.assign(process.env, { DAEBOT_SIGN: "1" }, env);
    if (!env.DAEBOT_SIGN_KEYCHAIN) delete process.env.DAEBOT_SIGN_KEYCHAIN;
    try { return (await import(`../electron-builder.config.mjs?t=${Math.random()}`)).default; } finally { process.env = saved; }
  };
  assert.equal((await load({})).dmg.sign, true);
  assert.equal((await load({ DAEBOT_SIGN_KEYCHAIN: "/k/kit.keychain-db" })).dmg.sign, false);
});

test("mac-sign: passes DAEBOT_SIGN_KEYCHAIN to codesign as the keychain", async () => {
  // Stub @electron/osx-sign so nothing is signed: capture the options mac-sign hands it.
  const seen = [];
  const id = require.resolve("@electron/osx-sign");
  require.cache[id] = { id, filename: id, loaded: true, exports: { signAsync: async (o) => { seen.push(o); } } };
  const saved = { ...process.env };
  process.env.DAEBOT_SIGN_KEYCHAIN = "/k/kit.keychain-db";
  process.env.DAEBOT_SIGN_HASH = "ABC123";
  try {
    const macSign = require("./mac-sign.cjs");
    await macSign({ app: "/d/Daebot.app", identity: "ANTHONY JOSEPH CONTI (VJ44THJ238)" });
  } finally { process.env = saved; }
  assert.equal(seen.length, 1);
  assert.equal(seen[0].keychain, "/k/kit.keychain-db");
  assert.equal(seen[0].identity, "ABC123");
});

test("updateFeedEntry still re-hashes one entry", () => {
  const yml = "files:\n  - url: a.dmg\n    sha512: old\n    size: 1\n";
  assert.match(updateFeedEntry(yml, "a.dmg", { sha512: "new", size: 2 }), /sha512: new\n    size: 2/);
});
