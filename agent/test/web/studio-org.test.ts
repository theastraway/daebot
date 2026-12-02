import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error plain browser module
import { commonPrefix, shortName, orgTree, teamSize, orgDepth } from "../../web/studio-org.js";

test("the shared company prefix comes off desk names; a lone or minority prefix stays", () => {
  const names = ["Umbrella Edge CEO", "Umbrella Edge CFO", "Umbrella Edge Web Engineer", "Umbrella Edge Legal and Compliance", "Scout"];
  const p = commonPrefix(names);
  assert.equal(p, "Umbrella Edge");
  assert.equal(shortName("Umbrella Edge Web Engineer", p), "Web Engineer");
  assert.equal(shortName("Scout", p), "Scout");
  assert.equal(shortName("Umbrella Edge", p), "Umbrella Edge", "never empties a name");
  assert.equal(shortName("Umbrella Edge - Ops", p), "Ops");
  assert.equal(commonPrefix(["Scout", "Quill", "Forge", "Lens"]), "");
  assert.equal(commonPrefix(["Acme Sales", "Acme Ops"]), "", "two bots are too few to call it a company prefix");
  assert.equal(commonPrefix(["Acme Sales", "Acme Ops", "Lens", "Forge", "Quill"]), "", "under 60% keeps names whole");
});

test("org tree: children by manager, missing managers hang off main; team size and depth", () => {
  const bots = [
    { id: "main", name: "Daebot" },
    { id: "ceo", name: "CEO", reportsTo: "main" },
    { id: "cmo", name: "CMO", reportsTo: "ceo" },
    { id: "seo", name: "SEO", reportsTo: "cmo" },
    { id: "lost", name: "Lost", reportsTo: "gone" },
  ];
  const kids = orgTree(bots);
  assert.deepEqual(kids.get("main").map((b: { id: string }) => b.id), ["ceo", "lost"]);
  assert.deepEqual(kids.get("cmo").map((b: { id: string }) => b.id), ["seo"]);
  assert.equal(teamSize(kids, "main"), 4);
  assert.equal(teamSize(kids, "ceo"), 2);
  assert.equal(orgDepth(kids), 4);
});
