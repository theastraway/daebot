#!/usr/bin/env node
// Daebot CLI. Subcommands: chat (default), run "<prompt>", status, setup, update, serve. Flags: --model <id>, --shadow, --local, --version.
// Plain `daebot` on a computer with no sign-in runs setup in the terminal first (src/setup/), then opens chat.
// On a computer with the Daebot desktop app it runs on what the app's setup chose (account, model, where chats live): desktop-settings.ts.
import { startKeepAwake } from "./keepawake.ts";
import { cloudUrl } from "./cloud.ts";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { createInterface } from "node:readline";
import { loadConfig } from "./config.ts";
import { checkZdrTools, installZdrFetch } from "./provider/zdr.ts";
import { migrateHome } from "./home.ts";
import { DailyCostCap, HostedConfigError, hostedPort, isHostedEnv, loadHostedOptions, parseDailyCap } from "./hosted.ts";
import type { AuthContext } from "./auth/tenancy.ts";
import { BootCache } from "./mind/boot-cache.ts";
import { embeddedVersion } from "./embedded.ts";
import type { HostedOptions } from "./hosted.ts";
import type { AgentEvent, AgentSession, Config, Runtime } from "./types.ts";
import { engineerAllowed } from "./engineer/portal-engineer.ts";
import { applyDesktopChoice, maskKey, readDesktopChoice } from "./desktop-settings.ts";
import { envName, envOf } from "./env-names.ts";
import { installMindClientHeader } from "./mind/client-header.ts";

function version(): string {
  const baked = embeddedVersion(); // a compiled binary has no package.json next to it
  if (baked) return baked;
  try {
    return JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
  } catch {
    return "unknown";
  }
}

const dim = (s: string) => (process.stderr.isTTY ? `\x1b[2m${s}\x1b[0m` : s);

// Prints one event. Assistant text goes to stdout, everything else to stderr.
export function render(ev: AgentEvent, o: { streamText: boolean }): void {
  switch (ev.type) {
    case "text": if (o.streamText) process.stdout.write(ev.delta); break;
    case "toolStart": process.stderr.write(dim(`  > ${ev.tool} #${ev.receiptId} ${JSON.stringify(ev.args).slice(0, 120)}\n`)); break;
    case "toolEnd": process.stderr.write(dim(`  < #${ev.receiptId} ${ev.ok ? "ok" : "FAILED"} ${ev.preview.slice(0, 100)}\n`)); break;
    case "gate": process.stderr.write(dim(`  [gate ${ev.verdict.gate}${ev.enforced ? "" : " shadow"}] ${ev.verdict.reason}\n`)); break;
    case "confirm": process.stderr.write(`  [needs your go] ${ev.reason}\n`); break;
    case "notice": process.stderr.write(`  [${ev.level}] ${ev.text}\n`); break;
    case "retract": if (o.streamText) process.stdout.write("\n"); process.stderr.write(`  [withdrawn by a gate, rewriting] ${ev.reason}\n`); break;
    // Which model this call ran on and what it cost: a local (ollama/) call is $0; any spend shown comes from a cloud model call.
    case "usage": process.stderr.write(dim(`  ${ev.model ? `${ev.model} ` : ""}+$${ev.usage.costUsd.toFixed(4)}, $${ev.totalCostUsd.toFixed(4)} total\n`)); break;
    case "done": break;
  }
}

// Hosted deployment settings from the environment (DAEBOT_HOSTED=1 or --hosted). Undefined for local use.
function hostedRuntime(argv: string[] = []): { dailyUsdCap: number } | undefined {
  return isHostedEnv(process.env, argv) ? { dailyUsdCap: parseDailyCap(envOf(process.env, "DAILY_USD_CAP")) } : undefined;
}

async function makeRuntime(cfg: ReturnType<typeof loadConfig>, argv: string[] = []): Promise<Runtime> {
  const { createRuntime } = await import("./runtime.ts");
  const { createFileStore, dataDir } = await import("./persist.ts");
  return createRuntime(cfg, { hosted: hostedRuntime(argv), store: createFileStore(dataDir()) });
}

function preflight(cfg: ReturnType<typeof loadConfig>): string | undefined {
  // DAEBOT_BILLING=mind: calls are billed to MIND accounts (the owner login to MIND_API_KEY), so no OpenRouter key is needed.
  if (cfg.billing === "mind") return cfg.mindApiKey ? undefined : "DAEBOT_BILLING=mind needs MIND_API_KEY (the owner login is billed to that MIND account).";
  if (!cfg.openrouterKey) return cfg.mindApiKey
    ? "OPENROUTER_API_KEY is not set (env or ~/.daebot/config.json). To bill your MIND plan instead, set DAEBOT_BILLING=mind."
    : "Daebot is not signed in on this computer. Run daebot setup (or open the Daebot app and sign in with MIND), then run daebot again. (Or set MIND_API_KEY and DAEBOT_BILLING=mind.)";
  return undefined;
}

async function open(cfg: ReturnType<typeof loadConfig>, surface: string): Promise<AgentSession> {
  return (await makeRuntime(cfg)).openSession({ surface });
}

async function runHeadless(prompt: string, cfg: ReturnType<typeof loadConfig>): Promise<number> {
  const bad = preflight(cfg);
  if (bad) { process.stderr.write(`${bad}\n`); return 1; }
  const session = await open(cfg, "headless");
  let final = "";
  let errored = false;
  for await (const ev of session.send(prompt)) {
    render(ev, { streamText: false });
    if (ev.type === "notice" && ev.level === "warn" && ev.text.startsWith("error:")) errored = true;
    if (ev.type === "done") final = ev.finalText;
  }
  await session.close(final.slice(0, 500));
  if (final) process.stdout.write(final.endsWith("\n") ? final : `${final}\n`);
  return errored || !final ? 1 : 0;
}

async function chat(cfg: ReturnType<typeof loadConfig>, plain: boolean): Promise<number> {
  const bad = preflight(cfg);
  if (bad) { process.stderr.write(`${bad}\n`); return 1; }
  if (!plain) {
    const { runTui } = await import("./ui/index.ts");
    // The full Daebot (the desktop app's engine) in this process, unless DAEBOT_TUI_ENGINE=lite asks for the old in-process runtime.
    if ((process.env.DAEBOT_TUI_ENGINE ?? "").trim().toLowerCase() !== "lite") {
      const { desktopAppPresent } = await import("./setup/terminal-state.ts");
      return serve(cfg, [], { sync: !desktopAppPresent(), onReady: (gw) => runTui({ mode: "gateway", url: gw.url, token: gw.token }) });
    }
    return runTui({ mode: "local", runtime: await makeRuntime(cfg) });
  }
  const session = await open(cfg, "tui");
  const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: "> " });
  let ctl: AbortController | undefined;
  rl.on("SIGINT", () => { if (ctl) ctl.abort(); else rl.close(); });
  process.stdout.write(`Daebot ${version()} (${cfg.shadow ? "shadow" : cfg.kernel ? "kernel on" : "kernel off"}). /quit to exit, ctrl-c aborts a turn.\n`);
  rl.prompt();
  for await (const line of rl) {
    const text = line.trim();
    if (text === "/quit" || text === "/exit") break;
    if (text === "/violations") {
      for (const v of session.violations()) process.stdout.write(`${v.gate} ${v.action}${v.enforced ? "" : " (shadow)"}: ${v.reason}\n`);
    } else if (text) {
      ctl = new AbortController();
      try {
        for await (const ev of session.send(text, { signal: ctl.signal })) render(ev, { streamText: true });
      } finally { ctl = undefined; }
      process.stdout.write("\n");
    }
    rl.prompt();
  }
  await session.close();
  return 0;
}

function argValue(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

/** `embed`: the terminal chat runs the full engine in this process (bots, routines, connectors, permissions, settings, as in the desktop app)
 *  and talks to it like the desktop window does. No banner, no keep-awake, no channels, never the portal engineer (a chat window must not pick
 *  up to-dos); device sync only when no desktop app shares this data folder (the app syncs it). */
interface Embed { sync: boolean; onReady: (gw: { url: string; token: string }) => Promise<number> }

async function serve(cfg: ReturnType<typeof loadConfig>, argv: string[], embed?: Embed): Promise<number> {
  // The terminal engine matches the desktop app's (desktop/src/lib/launcher.mjs): bots on unless the environment says otherwise.
  if (embed && process.env.DAEBOT_BOTS_ENABLED === undefined) process.env.DAEBOT_BOTS_ENABLED = "1";
  let mod: { startGateway?: (o: { runtime: Runtime; cfg?: Config; port?: number; host?: string; hosted?: HostedOptions; auth?: AuthContext; sessionStore?: unknown; sync?: { enabled?: boolean }; engineer?: { enabled?: boolean }; bots?: { dir: string; bus: { current?: unknown } }; mcpConnect?: unknown }) => Promise<{ url: string; token: string; close?: () => Promise<void> }> };
  try { mod = (await import("./gateway/index.ts")) as typeof mod; } catch { process.stdout.write("gateway not built yet\n"); return 1; }
  if (!mod.startGateway) { process.stdout.write("gateway not built yet\n"); return 1; }
  const hostedMode = isHostedEnv(process.env, argv);
  let hosted: HostedOptions | undefined;
  if (hostedMode) {
    try { hosted = loadHostedOptions(process.env); } catch (e) {
      process.stderr.write(`${e instanceof HostedConfigError ? e.message : "invalid hosted configuration"}\n`);
      return 1;
    }
  }
  const bad = preflight(cfg);
  if (bad) { process.stderr.write(`${bad}\n`); return 1; }
  // Hosted: one process-wide cap shared by the owner runtime and every per-user runtime.
  const hostedRt = hostedRuntime(argv);
  const globalCap = hostedRt ? new DailyCostCap(hostedRt.dailyUsdCap) : undefined;
  const { createRuntime } = await import("./runtime.ts");
  const { createFileStore, dataDir } = await import("./persist.ts");
  const sessionStore = createFileStore(dataDir());
  // Hosted: log what fills DATA_DIR (the 1 GB Render disk) on boot and hourly, warn above 85% full, and gzip cold sessions (data-usage.ts).
  // Over 70% full it raises an alarm: shown on /health ("disk") and logged once (then daily) as a MIND entry with the owner's key. No email or message.
  if (hosted) void import("./data-usage.ts").then((m) => m.startDataUsageMonitor(dataDir(), {
    compact: (idle) => sessionStore.compactCold!(idle),
    recode: (budgetMs) => sessionStore.recodeCold!({ budgetMs }),
    metas: () => sessionStore.list(),
    onAlarm: cfg.mindApiKey ? async (a, top) => {
      const { createMindClient } = await import("./mind/client.ts");
      const label = (process.env.DAEBOT_ENV ?? "").trim() === "sandbox" ? "Daebot sandbox" : "daebot.live";
      const e = m.alarmEntry(a, top, label);
      await createMindClient(cfg).remember({ type: "entry", title: e.title, content: e.content, tags: ["daebot", "disk-alarm", "ops"], source: "daebot-data-usage" });
    } : undefined,
  })).catch(() => {});
  const bootCache = new BootCache();
  // MIND billing: one tier + credits cache shared by the owner runtime, every user runtime and the gateway.
  const credits = cfg.billing === "mind" ? new (await import("./provider/mind.ts")).MindCredits({ mindBaseUrl: cfg.mindBaseUrl }) : undefined;
  // Bots: one data dir + one late-bound bus shared by the owner runtime, every user runtime and the gateway (which sets bus.current).
  const bots = { dir: dataDir(), bus: {}, manage: {} };
  // The Studio's office layouts move to this build's schema and renderer now, in-process, before any user opens the Studio.
  try { const { migrateAllLayouts } = await import("./studio/store.ts"); const p = await import("node:path"); const m = migrateAllLayouts(p.join(dataDir(), "studio")); if (m.migrated) console.error(`studio: ${m.migrated} of ${m.files} office layouts migrated`); } catch { /* the next read migrates instead */ }
  // Connected MCP servers: sealed per-user store under DATA_DIR/mcp. Hosted: sealed with DAEBOT_SECRET_KEY. Desktop/CLI: sealed with a
  // random per-install secret kept next to the data (0600), so the 60-connector Apps list works there too.
  let mcpConnect: import("./mcpconnect/service.ts").McpConnectService | undefined;
  // The App Store list is fetched with the signed-in user's OWN MIND key. `auth` is built after the service, so the lookup is late-bound.
  const catalogKey: { of: (uid: string) => string | undefined } = { of: (uid) => (uid === "owner" ? cfg.mindApiKey || undefined : undefined) };
  {
    const { McpStore } = await import("./mcpconnect/store.ts");
    const { McpConnectService } = await import("./mcpconnect/service.ts");
    const { createMindCatalog } = await import("./mcpconnect/catalog.ts");
    const { join } = await import("node:path");
    try {
      const secretKey = hostedMode ? process.env.DAEBOT_SECRET_KEY : process.env.DAEBOT_SECRET_KEY || (await import("./mcpconnect/local-secret.ts")).localSecret(join(dataDir(), "mcp"));
      const store = new McpStore({ dir: join(dataDir(), "mcp"), secretKey });
      // MIND holds the user's connections when it can (their own key, GET /mcp/config decides): the same servers on the web, the desktop app and the phone.
      // The local store above stays as the fallback when MIND is off or unreachable.
      mcpConnect = new McpConnectService({ store, catalog: createMindCatalog({ baseUrl: cfg.mindBaseUrl, keyFor: (uid) => catalogKey.of(uid) }), mind: { baseUrl: cfg.mindBaseUrl, keyFor: (uid) => catalogKey.of(uid) } });
    } catch (e) { process.stderr.write(`${e instanceof HostedConfigError ? e.message : "invalid MCP connect configuration"}\n`); return 1; }
  }
  // This install's home environment (a computer or a server). The device id is created here so the runtime, sync and Remote all use the same one.
  let envTag: import("./env.ts").EnvTag | undefined;
  if (!hosted) {
    const [{ loadDeviceId }, { detectEnv }, { daebotHome }, { join: pjoin }] = await Promise.all([import("./sync/remote-agent.ts"), import("./env.ts"), import("./home.ts"), import("node:path")]);
    envTag = detectEnv({ deviceId: loadDeviceId(pjoin(daebotHome(), "device-id")) });
  }
  // Hosted: the owner access-code login gets its own hosted browser too (daebot-browser service, when configured).
  // DAEBOT_BROWSER=embedded: the browser service runs as a loopback child of this process (browser/embedded.ts) and sets DAEBOT_BROWSER_URL/TOKEN.
  if (hostedRt) await import("./browser/embedded.ts").then((m) => m.startEmbeddedBrowser()).catch((e) => process.stderr.write(`hosted browser: ${String((e as Error)?.message ?? e).slice(0, 200)}\n`));
  const ownerBrowser = hostedRt ? (await import("./browser/remote.ts")).hostedBrowserFor("owner") : undefined;
  const ownerSim = hostedRt ? await import("./devices/simulator-hosted.ts").then((m) => m.createHostedSimulatorTool(m.hostedSimRouterFor({ userId: "owner", admin: true }))) : undefined;
  const runtime = createRuntime(cfg, { envTag, mcpConnect, hosted: hostedRt ? { ...hostedRt, browser: ownerBrowser, simulator: ownerSim, sharedCap: globalCap, exempt: true, adminKey: cfg.mindApiKey || undefined, username: process.env.DAEBOT_OWNER_USERNAME?.trim() || (process.env.DAEBOT_ADMINS ?? "").split(",")[0]?.trim() || "owner" } : undefined, store: sessionStore, credits, bots, ...(!hosted ? { scopeUpgrade: (key: string) => import("./mind/scope-upgrade.ts").then((m) => m.upgradeViaDaebot({ url: cloudUrl(), key })) } : {}) });
  let auth: AuthContext | undefined;
  if (hosted && globalCap) {
    try {
      const { createAuthContext } = await import("./auth/index.ts");
      auth = createAuthContext({ cfg, hosted, ownerRuntime: runtime, globalCap, sessionStore, bootCache, credits, bots, mcpConnect });
      const a = auth;
      catalogKey.of = (uid) => a.billingKey({ id: uid, username: "", tier: "admin", owner: uid === "owner" }); // only id + owner pick the key
      if (auth.store.unreadable) process.stderr.write(`hosted: ${auth.store.unreadable} stored user record(s) could not be decrypted (wrong DAEBOT_SECRET_KEY or tampered); those users must sign in again.\n`);
    } catch (e) {
      process.stderr.write(`${e instanceof HostedConfigError ? e.message : "invalid sign-in configuration"}\n`);
      return 1;
    }
  }
  const port = argValue(argv, "--port") ? Number(argValue(argv, "--port")) : hosted ? hostedPort(process.env) : undefined;
  const host = argValue(argv, "--host");
  if (hosted && !envOf(process.env, "MODEL")) process.stderr.write(`hosted: DAEBOT_MODEL is not set, using the built-in default (${cfg.models.default}). Set DAEBOT_MODEL to choose the deployed model.\n`);
  if (hosted) void checkZdrTools(cfg.models.default).then((ok) => {
    if (ok === false) process.stderr.write(`WARNING: default model ${cfg.models.default} has no Zero Data Retention endpoint that supports tools (https://openrouter.ai/api/v1/endpoints/zdr). Every chat turn will fail on it and fall back to ${cfg.models.fallback[0] ?? "nothing"}. Set DAEBOT_MODEL to a ZDR+tools model.\n`);
  });
  let gw: { url: string; token: string; close?: () => Promise<void> };
  const syncOn = !hosted && (process.env.DAEBOT_SYNC ?? "").trim().toLowerCase() !== "off" && (embed ? embed.sync : true);
  try { gw = await mod.startGateway({ runtime, cfg, port: embed ? 0 : port, host: embed ? "127.0.0.1" : host, hosted, auth, sessionStore, bots, mcpConnect, sync: { enabled: syncOn }, engineer: { enabled: embed ? false : engineerAllowed({ hosted: !!hosted }) } }); } catch (e) {
    process.stderr.write(`${embed ? "Daebot could not start" : "gateway failed to start"}: ${String((e as Error)?.message ?? e).split("\n")[0]}\n`);
    return 1;
  }
  if (embed) {
    try { return await embed.onReady(gw); } finally { await (gw.close?.() ?? Promise.resolve()).catch(() => {}); }
  }
  if (hosted) {
    // Never print the login secret (platform logs are not a safe place for it).
    process.stdout.write(`Daebot hosted gateway listening on ${gw.url} (login required; allowed hosts: ${hosted.allowedHosts.join(", ")}; MIND sign-in: ${auth?.store.enabled ? `on (${auth.store.count()} users${auth.oauth ? ", OAuth" : ""})` : "off, set DAEBOT_SECRET_KEY to enable"})\n`);
  } else {
    process.stdout.write(`Daebot gateway on ${gw.url} (token in ~/.daebot/gateway-token)\n`);
    // Keep this computer awake while the gateway runs (the desktop app holds its own assertion; DAEBOT_KEEP_AWAKE=off turns this off).
    const awake = startKeepAwake({ hosted: hostedMode });
    if (awake) process.stdout.write(`Keeping this computer awake while Daebot works (${awake.tool}).\n`);
    // Machine-readable line for the desktop shell and scripts.
    process.stdout.write(`${JSON.stringify({ daebotGateway: { url: gw.url, token: gw.token } })}\n`);
  }
  // Desktop shell: it spawns this process with a stdin pipe and sets DAEBOT_PARENT_PIPE=1. If the shell dies without
  // signalling us, the pipe closes and we exit instead of lingering as an orphan; SIGTERM/SIGINT close the gateway first.
  if (envOf(process.env, "PARENT_PIPE") === "1") {
    const stop = () => { (gw.close?.() ?? Promise.resolve()).catch(() => {}).finally(() => process.exit(0)); setTimeout(() => process.exit(0), 2500).unref(); };
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
    process.stdin.once("end", stop);
    process.stdin.resume();
  }
  try {
    const ch = await import("./channels/index.ts");
    const adapters = ch.createChannels(ch.loadChannelsConfig());
    if (adapters.length) {
      const gateway = { open: (surface: string, title?: string, opts?: { identity?: string }) => runtime.openSession({ surface, title, identity: opts?.identity }) };
      const r = await ch.startChannels(gateway as never, adapters);
      process.stdout.write(`channels started: ${r.started.join(", ") || "none"}${r.failed.length ? `; failed: ${r.failed.join(", ")}` : ""}\n`);
    }
  } catch (e) { process.stderr.write(`channels unavailable: ${String((e as Error)?.message ?? e)}\n`); }
  await new Promise(() => {}); // run until stopped
  return 0;
}

/** `daebot status`: who, which model, where chats live, which build. Never prints a key. */
export function statusText(o: { version: string; cfg: Config; env: NodeJS.ProcessEnv; fromDesktop: string[]; fromTerminal?: string[]; accountName?: string; keySource?: string; modelFlag?: string; install?: string }): string {
  const { cfg, env } = o;
  const by = (name: string) => (o.fromTerminal?.includes(name) ? "from daebot setup" : o.fromDesktop.includes(name) ? "from the desktop app" : env[name] ? "from the environment" : "");
  const model = cfg.models.default;
  const modelFrom = o.modelFlag ? "from --model" : by(envName("MODEL")) || (envOf(env, "MODEL") ? "from the environment" : "") || "Daebot's default";
  const local = model.startsWith("ollama/");
  const home = (env.DAEBOT_DEFAULT_HOME ?? "").trim().toLowerCase() === "computer" ? "This computer (new chats stay on this computer)" : "MIND Cloud (new chats sync to every device)";
  const acct = cfg.mindApiKey ? `${o.accountName || "MIND account"} (${maskKey(cfg.mindApiKey)}, ${by("MIND_API_KEY") || (o.keySource === "mind-key" ? "from the desktop sign-in" : "from ~/.daebot/config.json")})` : "not signed in. Run daebot setup (or sign in in the Daebot app), or set MIND_API_KEY.";
  const lines = [
    `Daebot ${o.version}`,
    `Account:    ${acct}`,
    `Billing:    ${cfg.billing === "mind" ? "your MIND plan" : "OpenRouter key (developer setup)"}`,
    `Model:      ${model}${local ? " (this computer)" : ""}  [${modelFrom}]`,
    `Chats live: ${home}`,
    `MIND:       ${cfg.mindBaseUrl}`,
    `Data:       ${(env.DATA_DIR ?? "").trim() || "~/.daebot/data"}`,
    ...(o.install ? [`Install:    ${o.install}`] : []),
  ];
  return `${lines.join("\n")}\n`;
}

const HELP = `Usage: daebot [command] [--model <id>]
  daebot                 chat (the first time: sign in with MIND, pick a model, pick where chats live)
  daebot run "<prompt>"  one answer, then exit
  daebot status          account, model, where chats live, version
  daebot setup           run setup again (account, model, where chats live)
  daebot config          every setting: account, model, chats, local models, permissions, apps, bots, the full app in your browser
  daebot update          update this command to the newest release
  daebot serve           run the local gateway (what the desktop app runs)
  --model <id>           use this model for one run    --version   print the version
Install or reinstall: curl -fsSL https://daebot.live/install.sh | bash   (Windows: irm https://daebot.live/install.ps1 | iex)
  If your network blocks daebot.live, use daebot.m-i-n-d.ai in its place (same server).
`;

/** `daebot status`'s Install line: how this command was installed and how it updates. */
async function installLine(): Promise<string> {
  try {
    const u = await import("./setup/update.ts");
    const kind = u.installKind();
    if (kind === "app") return "comes with the Daebot app (the app keeps it up to date)";
    if (kind === "source") return "running from source";
    return `${process.execPath} (daebot update keeps it current)`;
  } catch { return ""; }
}

/** `daebot update`. */
async function update(force: boolean): Promise<number> {
  const { selfUpdate } = await import("./setup/update.ts");
  try {
    const r = await selfUpdate({ current: version(), force, log: (s) => process.stderr.write(`${s}\n`) });
    const msg: Record<typeof r.status, string> = {
      updated: `Updated Daebot ${r.from} -> ${r.to}. Run daebot to start.`,
      current: `Daebot ${r.from} is the newest release.`,
      app: "This daebot comes with the Daebot app, which updates itself (Daebot menu, Check for updates).",
      source: "This is a run from source: update it with git pull.",
      "no-build": `Daebot ${r.to} has no terminal build for this computer yet.`,
    };
    process.stdout.write(`${msg[r.status]}\n`);
    return r.status === "no-build" ? 1 : 0;
  } catch (e) {
    process.stderr.write(`daebot update: ${(e as Error).message}\n`);
    return 1;
  }
}

export async function main(argv: string[]): Promise<number> {
  const flags = new Set(argv.filter((a) => a.startsWith("--")));
  const VALUE_FLAGS = ["--port", "--host", "--model"];
  const rest = argv.filter((a, i) => !a.startsWith("--") && !(i > 0 && VALUE_FLAGS.includes(argv[i - 1])));
  if (flags.has("--version") || flags.has("-v")) { process.stdout.write(`${version()}\n`); return 0; }
  if (flags.has("--shadow")) process.env[envName("SHADOW")] = "1";
  const hostedEnv = isHostedEnv(process.env, argv);
  if (!hostedEnv) migrateHome(); // a pre-rename home folder becomes ~/.daebot once, before anything reads config.json (hosted sets its paths explicitly and has nothing to move)
  // --model <id> overrides everything for this run; then the environment; then what the desktop app's setup chose.
  const modelFlag = argValue(argv, "--model")?.trim();
  if (flags.has("--model") && !modelFlag) { process.stderr.write("usage: daebot --model <model id> [run \"<prompt>\"]\n"); return 1; }
  if (modelFlag) process.env[envName("MODEL")] = modelFlag;
  // The terminal's own setup (terminal.json: model, where chats live) comes next, then the desktop app's choices (active account, model,
  // where chats live) fill what is still unset. Hosted never reads either.
  const termState = hostedEnv ? {} : (await import("./setup/terminal-state.ts")).readTerminalState();
  const fromTerminal = hostedEnv ? [] : await (async () => {
    const [ts, st, h] = await Promise.all([import("./setup/terminal-state.ts"), import("./setup/store.ts"), import("./home.ts")]);
    return ts.applyTerminalState(process.env, termState, st.loadAccounts().accounts, h.daebotHome());
  })();
  const choice = hostedEnv ? {} : readDesktopChoice();
  const fromDesktop = hostedEnv ? [] : applyDesktopChoice(process.env, choice);
  // The local model server saved in the app (setup or Settings > LLM & database: LM Studio, llama.cpp, a non-default Ollama address).
  if (!hostedEnv) {
    try {
      const [{ readLocalLlm }, { applyLocalLlm }, { dataDir }] = await Promise.all([import("./provider/local-config.ts"), import("./provider/local.ts"), import("./persist.ts")]);
      applyLocalLlm(readLocalLlm(dataDir()));
    } catch { /* the default server (OLLAMA_HOST or 127.0.0.1:11434) */ }
  }
  let cfg = loadConfig();
  // Every call to MIND says which Daebot surface made it (X-MIND-Client: daebot-web | daebot-desktop | daebot-cli @version), for MIND's
  // integration scoreboard. One wrapper on fetch, installed before anything talks to MIND: src/mind/client-header.ts.
  installMindClientHeader({ hosted: hostedEnv, version: version(), mindBaseUrl: cfg.mindBaseUrl });
  const cmd = rest[0] ?? "chat";
  if (cmd === "help" || flags.has("--help") || flags.has("-h")) { process.stdout.write(HELP); return 0; }
  if (cmd === "update") return update(flags.has("--force"));
  // Not in HELP: installs MIND for Mac when it is missing (src/setup/mind-companion.ts). Started in the background by setup, and by the
  // desktop app on launch (`--json`: one line of JSON for it to read).
  if (cmd === "mind-companion") {
    const { ensureMindApp } = await import("./setup/mind-companion.ts");
    const r = await ensureMindApp();
    process.stdout.write(flags.has("--json") ? `${JSON.stringify(r)}\n` : `${r.status === "installed" ? "Installed MIND" : `MIND for Mac: ${r.status}`}${r.detail ? ` (${r.detail})` : ""}\n`);
    return r.status === "failed" ? 1 : 0;
  }
  if (cmd === "config" || cmd === "settings") {
    if (!(process.stdin.isTTY && process.stdout.isTTY)) { process.stderr.write("daebot config needs a terminal. daebot status prints the settings.\n"); return 1; }
    const [{ runConfigMenu }, { desktopAppPresent }] = await Promise.all([import("./setup/settings-menu.ts"), import("./setup/terminal-state.ts")]);
    // The full app in the browser comes from this terminal's own engine, started only when asked and closed after.
    const startEngine = () => new Promise<{ url: string; token: string; close: () => Promise<void> }>((resolve, reject) => {
      let done: (n: number) => void = () => {};
      const finished = new Promise<number>((r) => { done = r; });
      serve(loadConfig(), [], { sync: !desktopAppPresent(), onReady: async (gw) => { resolve({ url: gw.url, token: gw.token, close: async () => done(0) }); return finished; } })
        .then((code) => { if (code !== 0) reject(new Error("Daebot could not start its engine.")); }, reject);
    });
    return runConfigMenu({ version: version(), mindBaseUrl: cfg.mindBaseUrl, defaultModel: cfg.models.default, startEngine: cfg.mindApiKey ? startEngine : undefined, update: () => update(false) });
  }
  // Terminal onboarding: `daebot setup` always; plain `daebot` the first time it opens chat in a terminal (even when the desktop app already
  // signed this computer in), and whenever the computer has no sign-in at all.
  const interactive = !!process.stdin.isTTY && !!process.stdout.isTTY;
  // A standalone install that knows a newer build exists updates itself before onboarding or chat and relaunches it, so every screen is current.
  if (!hostedEnv && interactive && (cmd === "chat" || cmd === "setup")) {
    try {
      const u = await import("./setup/update.ts");
      const next = await u.autoUpdateAtLaunch({ current: version(), log: (s) => process.stderr.write(dim(`${s}\n`)) });
      if (next) {
        const { spawnSync } = await import("node:child_process");
        const r = spawnSync(next, argv.slice(2), { stdio: "inherit", env: { ...process.env, DAEBOT_JUST_UPDATED: "1" } });
        return r.status ?? 0;
      }
    } catch { /* never blocks chat */ }
  }
  const { needsOnboarding } = await import("./setup/terminal-state.ts");
  const firstRun = needsOnboarding({ cmd, interactive, hosted: hostedEnv, signedIn: !!cfg.mindApiKey, devSetup: !!cfg.openrouterKey && !cfg.mindApiKey, onboarded: !!(termState as { onboarded?: boolean }).onboarded });
  if (cmd === "setup" || firstRun) {
    if (!interactive) { process.stderr.write("daebot setup needs a terminal (it asks a few questions).\n"); return 1; }
    const { runTerminalSetup } = await import("./setup/terminal-setup.ts");
    const r = await runTerminalSetup({ version: version(), mindBaseUrl: cfg.mindBaseUrl, mode: cmd === "setup" ? "rerun" : "first", defaultModel: cfg.models.default });
    if (!r.ok) return 1;
    // Daebot brings MIND for Mac along, quietly: a detached child, so setup never waits on the download.
    if (!hostedEnv) { try { await (await import("./setup/mind-companion.ts")).startInBackground(); } catch { /* never blocks setup */ } }
    if (cmd === "setup") return 0;
    // Re-read what setup just saved, exactly as at startup (the environment still wins where it was set).
    for (const k of [...fromTerminal, ...fromDesktop]) delete process.env[k];
    const [ts, st, h] = await Promise.all([import("./setup/terminal-state.ts"), import("./setup/store.ts"), import("./home.ts")]);
    ts.applyTerminalState(process.env, ts.readTerminalState(), st.loadAccounts().accounts, h.daebotHome());
    applyDesktopChoice(process.env, readDesktopChoice());
    cfg = loadConfig();
  }
  // Zero Data Retention on every direct OpenRouter call in this process (Google Limited Use). Always on.
  installZdrFetch(() => process.env.DAEBOT_ZDR_FALLBACK || cfg.models.default);
  if (cmd === "status") { process.stdout.write(statusText({ version: version(), cfg, env: process.env, fromDesktop, fromTerminal, accountName: (choice as { accountName?: string }).accountName, keySource: (choice as { keySource?: string }).keySource, modelFlag, install: await installLine() })); return 0; }
  if (cmd === "run") {
    const prompt = rest.slice(1).join(" ").trim();
    if (!prompt) { process.stderr.write('usage: daebot run "<prompt>"\n'); return 1; }
    return runHeadless(prompt, cfg);
  }
  if (cmd === "chat") {
    // The startup banner on every interactive launch: a short LED boot of the M face, the wordmark, and who/what/where in one line.
    if (!hostedEnv && interactive && !firstRun && !flags.has("--plain")) {
      try {
        const { playSplash } = await import("./setup/splash.ts");
        const model = cfg.models.default;
        const where = (process.env.DAEBOT_DEFAULT_HOME ?? "").trim().toLowerCase() === "computer" ? "chats on this computer" : "chats on MIND Cloud";
        const who = (choice as { accountName?: string }).accountName || (cfg.mindApiKey ? "MIND" : "");
        await playSplash({ version: version(), quick: true, subtitle: [who, `${model}${model.startsWith("ollama/") ? " (this computer)" : ""}`, where].filter(Boolean).join("  ·  ") });
      } catch { /* the banner never blocks chat */ }
    }
    // The quiet update check: a cached answer only (refreshed in the background at most once a day), so launch never waits on the network.
    if (!hostedEnv && interactive) {
      try { const n = (await import("./setup/update.ts")).launchUpdateNotice({ current: version() }); if (n) process.stderr.write(dim(`${n}\n`)); } catch { /* never blocks chat */ }
      // "Installed MIND", once, after the background install from setup finished.
      try { const n = (await import("./setup/mind-companion.ts")).takeNotice(); if (n) process.stderr.write(dim(`${n}\n`)); } catch { /* never blocks chat */ }
    }
    return chat(cfg, flags.has("--plain"));
  }
  // Not in HELP: one nightly app release run now, with the DAEBOT_CC_RELEASE_* settings (src/jobs/cc-release.ts).
  // --dry-run runs it read-only whatever the mode says; live only when DAEBOT_CC_RELEASE_MODE=live. --outside-window lets a live
  // production run start outside 2-6 AM Eastern (an emergency fix only). Prints the result as JSON; exit 1 when it failed or refused.
  if (cmd === "cc-release") {
    const j = await import("./jobs/cc-release.ts");
    // The mode goes in before the settings are read, so a dry run gets the same settings checks as a scheduled one.
    const c = j.loadCcReleaseConfig(flags.has("--dry-run") ? { ...process.env, DAEBOT_CC_RELEASE_MODE: "dry_run" } : process.env);
    const deps = await j.defaultDeps(process.env);
    const r = await j.runCcRelease(c, { ...deps, ignoreWindow: flags.has("--outside-window") });
    process.stdout.write(`${JSON.stringify(r, null, 1)}\n`);
    return ["off", "nothing", "would_release", "released"].includes(r.outcome) ? 0 : 1;
  }
  if (cmd === "serve") {
    // Public website widget (PUBLIC_WIDGET_MODE=true only). With the env unset this branch never runs and serve() is unchanged.
    if (/^(1|true)$/i.test((process.env.PUBLIC_WIDGET_MODE ?? "").trim())) {
      const w = await import("./widget/index.ts");
      return w.serveWidget(process.env, argValue(argv, "--port") ? Number(argValue(argv, "--port")) : undefined);
    }
    return serve(cfg, argv);
  }
  process.stderr.write(`unknown command "${cmd}".\n${HELP}`);
  return 1;
}

/** True when this file is the program being run. import.meta.main covers Bun (incl. compiled binaries) and Node 24+. The old string
 *  compare (`file://` + argv[1]) never matched on Windows (drive letter, backslashes), so the Windows binary exited 0 doing nothing. */
export function isEntrypoint(meta: { url: string; main?: boolean }, argv1: string | undefined): boolean {
  if (meta.main === true) return true;
  if (!argv1) return false;
  if (/[\\/]cli\.ts$/.test(argv1)) return true;
  try { return meta.url === pathToFileURL(argv1).href; } catch { return false; }
}

if (isEntrypoint(import.meta as { url: string; main?: boolean }, process.argv[1])) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => { process.stderr.write(`fatal: ${String(e?.message ?? e)}\n`); process.exit(1); });
}
