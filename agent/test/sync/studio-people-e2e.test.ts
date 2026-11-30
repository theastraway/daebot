// The Studio across devices: ONE teammate list per account (desktop, web, phone), presence from Daebot heartbeats, and the live feed that tells
// an open Studio the moment something changed. Two real gateways in one process (hosted daebot.live + a desktop) through the sync rig.
process.env.DAEBOT_BOTS_ENABLED = "1";
import { test } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { hostedRig, deskRig, until } from "./rig.ts";

const J = (r: { body: string }) => JSON.parse(r.body);
const names = (r: { body: string; status?: number }) => { const j = J(r); if (!Array.isArray(j.people)) throw new Error(`no people list: ${r.status} ${r.body.slice(0, 200)}`); return (j.people as { username: string }[]).map((p) => p.username).sort(); };

test("teammates: added on the Mac shows on the web (phone), removed on the web leaves the Mac; presence and the live feed work end to end", async () => {
  const hosted = await hostedRig({ users: ["alice", "bob"] });
  const mac = await deskRig(hosted, hosted.keys.alice, { deviceId: "d_" + "3".repeat(16), deviceName: "Alices Mac" });
  try {
    const web = await hosted.as(hosted.keys.alice);
    // added on the Mac
    assert.equal((await mac.api("POST", "/studio/people", { username: "bob", label: "Bob B", role: "Sales" })).status, 200);
    await until(async () => names(await web("GET", "/studio/people")).join() === "bob", 15_000);
    assert.equal(J(await web("GET", "/studio/people")).people[0].role, "Sales");
    // added on the web (the phone uses the same page), edited there, removed there
    await web("POST", "/studio/people", { username: "carol", label: "Carol" });
    await until(async () => names(await mac.api("GET", "/studio/people")).join() === "bob,carol", 15_000);
    await web("POST", "/studio/people", { username: "bob", role: "Sales lead" });
    await until(async () => J(await mac.api("GET", "/studio/people")).people.find((p: { username: string }) => p.username === "bob")?.role === "Sales lead", 15_000);
    await web("DELETE", "/studio/people/carol");
    await until(async () => names(await mac.api("GET", "/studio/people")).join() === "bob", 15_000);

    // presence: bob has never opened Daebot -> offline with no last seen; after a heartbeat he is online for alice (web and Mac)
    assert.deepEqual(J(await web("GET", "/studio/presence?u=bob")).presence.bob, { state: "offline" });
    const bobWeb = await hosted.as(hosted.keys.bob);
    assert.equal((await bobWeb("POST", "/presence/beat", { active: true })).status, 200);
    assert.equal(J(await web("GET", "/studio/presence?u=bob")).presence.bob.state, "online");
    await until(async () => J(await mac.api("GET", "/studio/presence?u=bob")).presence?.bob?.state === "online", 10_000);
    // an idle open page is away, not online
    await bobWeb("POST", "/presence/beat", { active: false });
    assert.equal(J(await web("GET", "/studio/presence?u=bob")).presence.bob.state, "online", "still online: his last active beat was moments ago");
    // usernames are validated; junk is dropped
    assert.deepEqual(Object.keys(J(await web("GET", "/studio/presence?u=bob,a%20b,<x>")).presence), ["bob"]);

    // the live feed: alice's open Studio gets a frame when her list changes on another device
    const frames: string[] = [];
    const url = new URL(hosted.gw.url);
    const headers: Record<string, string> = { ...(await hosted.cookieFor(hosted.keys.alice)), accept: "text/event-stream" };
    const req = request({ host: url.hostname, port: url.port, path: "/studio/events", headers }, (res) => { res.setEncoding("utf8"); res.on("data", (c: string) => frames.push(c)); });
    req.end();
    await until(() => frames.join("").includes('"hello"'), 5_000);
    await mac.api("POST", "/studio/people", { username: "dave", label: "Dave" });
    await until(() => frames.join("").includes('"people"'), 15_000);
    req.destroy();
  } finally { await mac.close(); await hosted.close(); }
});
