// release-cli.mjs Mac signing arguments: DAEBOT_SIGN_KEYCHAIN pins the kit keychain so codesign never searches a locked one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { signArgs } from "../../scripts/release-cli.mjs";

test("signArgs: no keychain flag unless DAEBOT_SIGN_KEYCHAIN is set", () => {
  const a = signArgs("/tmp/daebot", {});
  assert.ok(!a.includes("--keychain"));
  assert.equal(a[a.indexOf("--sign") + 1], "Developer ID Application: ANTHONY JOSEPH CONTI (VJ44THJ238)");
  assert.equal(a.at(-1), "/tmp/daebot");
});

test("signArgs: DAEBOT_SIGN_KEYCHAIN and DAEBOT_SIGN_HASH pin keychain and identity", () => {
  const a = signArgs("/tmp/daebot", { DAEBOT_SIGN_KEYCHAIN: "/k/mind-release.keychain-db", DAEBOT_SIGN_HASH: "492F" });
  assert.equal(a[a.indexOf("--keychain") + 1], "/k/mind-release.keychain-db");
  assert.equal(a[a.indexOf("--sign") + 1], "492F");
  assert.ok(a.includes("runtime") && a.includes("--timestamp"));
});
