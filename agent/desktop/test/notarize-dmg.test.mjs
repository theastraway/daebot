import { test } from "node:test";
import assert from "node:assert/strict";
import { updateFeedEntry } from "../scripts/notarize-dmg.mjs";
import { parseFeed } from "../scripts/feed-yml.mjs";

const FEED = `version: 0.3.80
files:
  - url: Daebot-0.3.80-mac-universal.zip
    sha512: ZIPHASH==
    size: 100
  - url: Daebot-0.3.80-mac-universal.dmg
    sha512: OLDDMG==
    size: 200
path: Daebot-0.3.80-mac-universal.zip
sha512: ZIPHASH==
releaseDate: '2026-12-02T17:11:45.407Z'
`;

test("re-hashes only the stapled DMG entry; the zip, path and top-level sha512 stay", () => {
  const out = parseFeed(updateFeedEntry(FEED, "Daebot-0.3.80-mac-universal.dmg", { sha512: "NEWDMG==", size: 250 }));
  assert.deepEqual(out.files, [
    { url: "Daebot-0.3.80-mac-universal.zip", sha512: "ZIPHASH==", size: 100 },
    { url: "Daebot-0.3.80-mac-universal.dmg", sha512: "NEWDMG==", size: 250 },
  ]);
  assert.equal(out.path, "Daebot-0.3.80-mac-universal.zip");
  assert.equal(out.sha512, "ZIPHASH==");
  assert.equal(out.version, "0.3.80");
});

test("a DMG the feed does not name is an error, never a silent no-op", () => {
  assert.throws(() => updateFeedEntry(FEED, "Daebot-0.3.81-mac-universal.dmg", { sha512: "x", size: 1 }), /not in the feed/);
});
