// A connected server's tool schema must stay a VALID JSON schema after cleaning. Found 2026-12-03: the old depth cut turned
// "type": "string" (deep in n8n's execute_workflow) into "type": {}, Claude refused every request carrying it, and Daebot fell back
// to a text-only model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanSchema } from "../../src/mcpconnect/service.ts";

function deep(levels: number): Record<string, unknown> {
  let s: Record<string, unknown> = { type: "string", enum: ["GET", "POST"], default: "GET", description: "HTTP method" };
  for (let i = 0; i < levels; i++) s = { type: "object", properties: { [`p${i}`]: s }, required: [`p${i}`], additionalProperties: false };
  return s;
}

function invalidAt(s: unknown, path = "$"): string[] {
  if (typeof s === "boolean") return [];
  if (!s || typeof s !== "object" || Array.isArray(s)) return [`${path}: not a schema`];
  const o = s as Record<string, unknown>;
  const bad: string[] = [];
  if ("type" in o && !(typeof o.type === "string" || (Array.isArray(o.type) && o.type.every((t) => typeof t === "string")))) bad.push(`${path}.type`);
  if ("enum" in o && !Array.isArray(o.enum)) bad.push(`${path}.enum`);
  if ("required" in o && !Array.isArray(o.required)) bad.push(`${path}.required`);
  for (const [k, v] of Object.entries(o)) {
    if (k === "properties" && v && typeof v === "object") for (const [n, x] of Object.entries(v)) bad.push(...invalidAt(x, `${path}.properties.${n}`));
    if (["items", "additionalProperties", "not"].includes(k) && typeof v === "object") bad.push(...invalidAt(v, `${path}.${k}`));
    if (["anyOf", "oneOf", "allOf"].includes(k) && Array.isArray(v)) v.forEach((x, i) => bad.push(...invalidAt(x, `${path}.${k}[${i}]`)));
  }
  return bad;
}

test("a deeply nested schema stays valid: too-deep parts become {} (anything), never a broken keyword", () => {
  for (const n of [1, 3, 4, 5, 8, 12]) {
    const out = cleanSchema(deep(n));
    assert.deepEqual(invalidAt(out), [], `depth ${n}`);
    assert.equal(out.type, "object");
  }
});

test("shallow schemas keep their keywords, enums and required lists exactly", () => {
  const out = cleanSchema({ type: "object", properties: { method: { type: "string", enum: ["GET", "POST"] }, n: { type: ["integer", "null"] } }, required: ["method"] });
  assert.deepEqual(out, { type: "object", properties: { method: { type: "string", enum: ["GET", "POST"] }, n: { type: ["integer", "null"] } }, required: ["method"] });
});

test("anyOf branches and a property literally named type are handled as schemas", () => {
  const out = cleanSchema({ type: "object", properties: { type: { type: "string" }, inputs: { anyOf: [{ type: "object", properties: { a: { type: "string" } } }, { type: "null" }] } } });
  assert.deepEqual(invalidAt(out), []);
  assert.deepEqual((out.properties as any).type, { type: "string" });
});

test("garbage keyword values are dropped rather than sent", () => {
  const out = cleanSchema({ type: "object", properties: { m: { type: {}, enum: {}, required: "x" } } });
  assert.deepEqual((out.properties as any).m, {});
});
