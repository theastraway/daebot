import { test } from "node:test";
import assert from "node:assert/strict";
import { routeFor } from "../../src/mind/routes.ts";

test("MIND routes the autopilot adds: workspaces list, projects of a workspace, project create as a LIFE project", () => {
  assert.deepEqual(routeFor("workspaces", { action: "list" }), { method: "GET", path: "/workspaces" });
  const l = routeFor("projects", { action: "list", workspace_id: "ws_personal_Co" });
  assert.equal(l.method, "GET");
  assert.equal(l.path, "/workspaces/ws_personal_Co/projects");
  const c = routeFor("projects", { action: "create", title: "Company Autopilot", description: "d", focus_id: "nope" });
  assert.deepEqual(c, { method: "POST", path: "/life/items", body: { title: "Company Autopilot", description: "d", item_type: "project" }, noRetry: true });
  assert.throws(() => routeFor("projects", { action: "delete" }), /unknown action/);
  assert.throws(() => routeFor("projects", { action: "list" }), /workspace_id/);
});
