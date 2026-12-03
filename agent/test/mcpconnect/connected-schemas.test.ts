// Every tool schema of every server connected on a client Windows PC (render, github, n8n, apify; as MIND stored them on 2026-12-03) must come
// out of cleanSchema as a VALID JSON Schema (2020-12, checked by Ajv), because one invalid schema makes Claude refuse the whole request and
// Daebot then answers with a fallback model. Found 2026-12-03: MIND's stored n8n create_agent and mutate_agent schemas carry
// "pattern": {}, "maximum": {} and "maxLength": {} deep inside (tools.166 in the live request), and verify_agent_mcp_server has a pattern
// that does not compile in unicode mode.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { cleanSchema } from "../../src/mcpconnect/service.ts";

const require = createRequire(import.meta.url);
const Ajv2020 = require("ajv/dist/2020").default;
const fixture: Record<string, { name: string; schema: unknown }[]> = JSON.parse(readFileSync(new URL("./fixtures/connected-tool-schemas.json", import.meta.url), "utf8"));

function problems(schema: unknown): string {
  const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: false, logger: false });
  if (!ajv.validateSchema(schema)) return ajv.errorsText(ajv.errors);
  try { ajv.compile(schema); } catch (e) { return (e as Error).message; }
  return "";
}

test("every connected tool schema is a valid JSON Schema after cleaning", () => {
  let n = 0;
  const bad: string[] = [];
  for (const [server, tools] of Object.entries(fixture)) {
    for (const t of tools) {
      n++;
      const why = problems(cleanSchema(t.schema));
      if (why) bad.push(`${server}/${t.name}: ${why.slice(0, 200)}`);
    }
  }
  assert.ok(n >= 130, `fixture has ${n} tools`);
  assert.deepEqual(bad, []);
});

test("the fixture really contains the broken n8n schemas (so the test above proves the fix)", () => {
  const n8n = Object.fromEntries(fixture.n8n.map((t) => [t.name, t.schema]));
  for (const name of ["create_agent", "mutate_agent", "verify_agent_mcp_server"]) assert.notEqual(problems(n8n[name]), "", name);
});

test("fixed-type keywords keep good values and drop wrong ones", () => {
  const out = cleanSchema({ type: "object", properties: {
    a: { type: "string", pattern: "^[a-z]+$", minLength: 1, maxLength: 9, format: "uri" },
    b: { type: "number", minimum: 0, maximum: {}, multipleOf: 0 },
    c: { type: "string", pattern: {}, maxLength: -1 },
    d: { type: "string", pattern: String.raw`^\=` }, // valid without the u flag, invalid with it
  } });
  const p = out.properties as Record<string, unknown>;
  assert.deepEqual(p.a, { type: "string", pattern: "^[a-z]+$", minLength: 1, maxLength: 9, format: "uri" });
  assert.deepEqual(p.b, { type: "number", minimum: 0 });
  assert.deepEqual(p.c, { type: "string" });
  assert.deepEqual(p.d, { type: "string" });
});
