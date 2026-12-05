#!/usr/bin/env node
// npm postinstall. A no-op unless DAEBOT_BROWSER=embedded (set on a hosted Render service): then it installs
// agent/browser-service's dependency (playwright-core) and Chromium's headless shell into browser-service/.ms-playwright,
// inside the deployed tree, so the gateway can start the hosted browser as a child (src/browser/embedded.ts).
// A failure is logged and never fails the build: the gateway then says the hosted browser is unavailable.
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

if ((process.env.DAEBOT_BROWSER ?? "").trim().toLowerCase() !== "embedded") process.exit(0);
const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "browser-service");
const env = { ...process.env, PLAYWRIGHT_BROWSERS_PATH: join(dir, ".ms-playwright") };
const run = (cmd, args) => spawnSync(cmd, args, { cwd: dir, env, stdio: "inherit" }).status === 0;
const ok = run("npm", ["install", "--omit=dev", "--no-audit", "--no-fund", "--ignore-scripts"])
  && run(process.execPath, [join(dir, "node_modules", "playwright-core", "cli.js"), "install", "--only-shell", "chromium"]);
console.log(ok ? "browser-install: hosted browser installed" : "browser-install: FAILED (the hosted browser will be unavailable)");
process.exit(0);
