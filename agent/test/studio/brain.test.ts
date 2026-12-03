import { test } from "node:test";
import assert from "node:assert/strict";
import { shapeBrain, brainQuery, BRAIN_MAX_NODES } from "../../src/studio/brain.ts";

const raw = {
  nodes: [
    { id: "MIND", labels: ["MIND"], properties: { entity_type: "Product", description: "Memory layer<SEP>older text" } },
    { id: "Daebot", labels: ["Daebot"], properties: { entity_type: "product" } },
    { id: "Anthony", labels: ["Anthony"], properties: { entity_type: "person", description: "Founder" } },
    { id: "Lonely", labels: ["Lonely"], properties: {} },
    { id: "MIND", labels: ["MIND"], properties: {} },
    { labels: ["no id"] },
  ],
  edges: [
    { source: "Daebot", target: "MIND", properties: { keywords: "runs on", weight: 3 } },
    { source: "MIND", target: "Daebot", properties: {} },
    { source: "Anthony", target: "MIND", properties: { description: "built it<SEP>x" } },
    { source: "Anthony", target: "Ghost", properties: {} },
    { source: "Anthony", target: "Anthony", properties: {} },
  ],
  is_truncated: false,
};

test("MIND's graph becomes ranked nodes and deduplicated edges between known nodes", () => {
  const g = shapeBrain(raw, { mind: "main" });
  assert.deepEqual(g.nodes.map((n) => n.id), ["MIND", "Anthony", "Daebot", "Lonely"]);
  assert.equal(g.nodes[0]!.degree, 2);
  assert.equal(g.nodes[0]!.type, "product");
  assert.equal(g.nodes[0]!.desc, "Memory layer", "the first merged description only");
  assert.equal(g.edges.length, 2, "duplicate, dangling and self edges are dropped");
  assert.deepEqual(g.edges.find((e) => e.a === "Anthony"), { a: "Anthony", b: "MIND", label: "built it", weight: 1 });
  assert.equal(g.edges.find((e) => e.a === "Daebot")!.weight, 3);
  assert.equal(g.total, 4);
  assert.equal(g.truncated, false);
  assert.equal(g.focus, "*");
});

test("the cap keeps the hubs and always the focused node; edges only between kept nodes", () => {
  const g = shapeBrain(raw, { mind: "bot-1", focus: "Lonely", max: 5 });
  assert.ok(g.nodes.some((n) => n.id === "Lonely"));
  const many = { nodes: Array.from({ length: 300 }, (_, i) => ({ id: `n${i}`, properties: {} })), edges: Array.from({ length: 299 }, (_, i) => ({ source: "n0", target: `n${i + 1}` })) };
  const big = shapeBrain(many, { mind: "main", max: 9999 });
  assert.equal(big.nodes.length, BRAIN_MAX_NODES);
  assert.equal(big.nodes[0]!.id, "n0");
  assert.equal(big.truncated, true);
  const ids = new Set(big.nodes.map((n) => n.id));
  assert.ok(big.edges.every((e) => ids.has(e.a) && ids.has(e.b)));
  const tiny = shapeBrain(many, { mind: "main", focus: "n299", max: 5 });
  assert.equal(tiny.nodes.length, 5);
  assert.ok(tiny.nodes.some((n) => n.id === "n299"));
});

test("junk payloads give an empty graph, never a throw", () => {
  for (const r of [null, undefined, "x", 3, { nodes: "no" }, { nodes: [null, 1, "s"], edges: [null] }]) {
    const g = shapeBrain(r, { mind: "main" });
    assert.deepEqual(g.nodes, []); assert.deepEqual(g.edges, []);
  }
});

test("the query reads the whole graph from its hubs, or one node's neighbourhood", () => {
  assert.equal(brainQuery(undefined, 60).label, "*");
  assert.equal(brainQuery("*", 60).max_depth, "3");
  const q = brainQuery("Daebot Studio", 60);
  assert.equal(q.label, "Daebot Studio"); assert.equal(q.max_depth, "2");
  assert.ok(Number(q.max_nodes) <= BRAIN_MAX_NODES * 2);
});
