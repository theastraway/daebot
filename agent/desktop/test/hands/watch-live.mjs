// Waits for a real person: reports pause and Esc twice as they happen. It acts on nothing and records no keys.
//   node desktop/test/hands/watch-live.mjs [seconds]
import { HelperProcess, helperPath } from "../../../src/hands/helper.ts";

const { helper } = await HelperProcess.start(helperPath(), "Hands watch test"), t = performance.now();
const begin = async () => { for (;;) try { return await helper.call("run.begin", { run: `w${performance.now()}`, mode: "full" }); } catch (e) { if (e.code !== "busy") throw e; await new Promise((r) => setTimeout(r, 500)); } };
helper.on("event", (e) => { if (e.ev === "paused" || e.ev === "stopped") console.log(`${Math.round(performance.now() - t)} ms  ${e.ev} by ${e.reason}`); if (e.ev === "stopped") process.exit(0); });
await begin();
setTimeout(() => { helper.close(); process.exit(0); }, 1000 * Number(process.argv[2] ?? 30));
