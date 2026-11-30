// The desktop shell's install-when-idle asks the local gateway whether anything is running (GET /desktop/idle), and relaunches only then.
// Queued sync work is not lost by a relaunch: sessions live on disk and the first full round after launch finds what daebot.live does not have.
process.env.DAEBOT_BOTS_ENABLED = "1";
import { test } from "node:test";
import assert from "node:assert/strict";
import { hostedRig, deskRig, localSession, until } from "./rig.ts";
import { http } from "../gateway/helpers.ts";

test("GET /desktop/idle: idle with nothing running, busy while a turn runs, idle again after; needs the gateway token", async () => {
  const hosted = await hostedRig();
  const desk = await deskRig(hosted, hosted.keys.alice);
  try {
    const idle = async () => JSON.parse((await desk.api("GET", "/desktop/idle")).body);
    const first = await idle();
    assert.deepEqual([first.idle, first.reason], [true, "nothing running"]);
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const p = desk.provider as any;
    const orig = p.stream.bind(p);
    p.stream = async function* (req: any) { await gate; yield* orig(req); };
    const sid = await localSession(desk, { surface: "desktop" });
    const sending = desk.api("POST", `/sessions/${sid}/send`, { text: "long job" });
    const busy = await until(async () => { const j = await idle(); return j.idle === false ? j : undefined; });
    assert.match(busy.reason, /turn\(s\) running|run\(s\) live/);
    release();
    await sending;
    await until(async () => (await idle()).idle === true);
    // the shell must present the gateway token
    assert.equal((await http(desk.gw.url, "GET", "/desktop/idle", {})).status, 401);
  } finally { await desk.close(); await hosted.close(); }
});

test("a session saved while sync could not run is pushed by the first round after a relaunch (nothing queued lives only in memory)", async () => {
  const hosted = await hostedRig();
  const first = await deskRig(hosted, hosted.keys.alice, { sync: false });
  const dir = first.dir;
  let sid = "";
  try {
    sid = await localSession(first, { surface: "desktop", title: "before the update" });
    await first.api("POST", `/sessions/${sid}/send`, { text: "typed just before the relaunch" });
  } finally { await first.close(); }
  assert.equal(hosted.store.load(sid), undefined);
  const after = await deskRig(hosted, hosted.keys.alice, { dir });
  try {
    await until(() => hosted.store.load(sid)?.history.some((e: any) => e.type === "user" && e.text === "typed just before the relaunch"));
  } finally { await after.close(); await hosted.close(); }
});
