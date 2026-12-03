import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error plain browser module
import { layoutGraph, brainHubs, neighbours, brainUrl, typeHue, hashStr } from "../../web/studio-brain.js";

const graph = {
  nodes: [{ id: "A", type: "person", degree: 3 }, { id: "B", type: "product", degree: 2 }, { id: "C", type: "product", degree: 2 }, { id: "D", type: "task", degree: 1 }, { id: "E", type: "task", degree: 0 }],
  edges: [{ a: "A", b: "B", label: "built" }, { a: "A", b: "C", label: "" }, { a: "B", b: "C", label: "" }, { a: "A", b: "D", label: "owns" }],
};

test("the layout is seeded (the same graph lands the same way) and stays inside its box", () => {
  const p1 = layoutGraph(graph.nodes, graph.edges, 400, 300, 120);
  const p2 = layoutGraph(graph.nodes, graph.edges, 400, 300, 120);
  assert.deepEqual([...p1.entries()], [...p2.entries()]);
  for (const { x, y } of p1.values()) { assert.ok(Math.abs(x) <= 200 && Math.abs(y) <= 150); }
  // Linked nodes end up nearer each other than the unlinked one.
  const d = (a: string, b: string) => Math.hypot(p1.get(a).x - p1.get(b).x, p1.get(a).y - p1.get(b).y);
  assert.ok(d("A", "B") < d("B", "E") || d("A", "D") < d("D", "E"));
  assert.equal(layoutGraph([], [], 10, 10).size, 0);
});

test("the slab shows the best-connected hubs and only their edges", () => {
  const h = brainHubs(graph, 3);
  assert.deepEqual(h.nodes.map((n: { id: string }) => n.id), ["A", "B", "C"]);
  assert.equal(h.edges.length, 3);
  assert.deepEqual(brainHubs(null, 3), { nodes: [], edges: [] });
});

test("a node's neighbours come best-connected first with the link's words", () => {
  const nb = neighbours(graph, "A");
  assert.deepEqual(nb.map((x: { node: { id: string } }) => x.node.id), ["B", "C", "D"]);
  assert.equal(nb[0].label, "built");
  assert.deepEqual(neighbours(graph, "E"), []);
});

test("the read URL names the bot's mind and the focus only when they are set", () => {
  assert.equal(brainUrl("main"), "/studio/brain?max=90");
  assert.equal(brainUrl("bot_1", "Daebot Studio"), "/studio/brain?mind=bot_1&focus=Daebot+Studio&max=90");
  assert.equal(brainUrl("main", "*"), "/studio/brain?max=90");
});

test("type colours are stable", () => {
  assert.equal(typeHue("Person"), typeHue("person"));
  assert.ok(typeHue("person") >= 0 && typeHue("person") < 360);
  assert.equal(hashStr("x"), hashStr("x"));
});
