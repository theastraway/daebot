// `daebot config` (and `/settings` in chat): every terminal setting, with no desktop app needed.
//   Account (sign in another, switch, sign out) · Model · Where chats live · Local model server · Permissions · Apps & connectors · Bots ·
//   the full Daebot app in the browser (every other setting: spend caps, routines, Studio, instructions), served by this terminal's own engine ·
//   Updates · Status.
// Terminal choices live in terminal.json. On a computer that also has the desktop app, they never change the app's own choices or its active account.
import { chmodSync, existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hostname } from "node:os";
import { daebotHome } from "../home.ts";
import { palette, canAnimate, playSplash } from "./splash.ts";
import { cloudModels, localModels, openBrowser, select, signIn, ask, type Choice, type ModelRow } from "./terminal-setup.ts";
import { activeAccount, addAccount, dataDirFor, loadAccounts, readSetup, saveLocalBase, type Account } from "./store.ts";
import { desktopAppPresent, readTerminalState, saveTerminalState } from "./terminal-state.ts";

type Env = Record<string, string | undefined>;
interface Io { input: NodeJS.ReadStream; output: NodeJS.WriteStream }

export interface ConfigOptions {
  version: string;
  mindBaseUrl: string;
  defaultModel: string;
  env?: Env;
  io?: Io;
  fetchImpl?: typeof fetch;
  /** Starts this terminal's engine and returns its address (for the full app in the browser). */
  startEngine?: () => Promise<{ url: string; token: string; close: () => Promise<void> }>;
  /** Runs `daebot update`. */
  update?: () => Promise<number>;
}

/** The terminal's account: terminal.json's choice, else the active one. */
export function terminalAccount(env: Env = process.env): Account | undefined {
  const id = readTerminalState(env).accountId;
  const all = loadAccounts(env).accounts;
  return (id && all.find((a) => a.id === id)) || activeAccount(env);
}

export function listBots(dataDir: string): { name: string; slug: string; model?: string }[] {
  const root = join(dataDir, "bots");
  const out: { name: string; slug: string; model?: string }[] = [];
  let owners: string[] = [];
  try { owners = readdirSync(root); } catch { return out; }
  for (const o of owners) {
    try {
      const j = JSON.parse(readFileSync(join(root, o, "bots.json"), "utf8"));
      for (const b of Object.values<any>(j?.bots ?? {})) if (b && typeof b.slug === "string") out.push({ name: String(b.name ?? b.slug).slice(0, 60), slug: b.slug, model: typeof b.model === "string" ? b.model : undefined });
    } catch { /* none */ }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function readPermMode(dataDir: string): string {
  try { const j = JSON.parse(readFileSync(join(dataDir, "permissions", "owner.json"), "utf8")); return typeof j?.mode === "string" ? j.mode : "risky"; } catch { return "risky"; }
}

const PERM_LABEL: Record<string, string> = { risky: "Ask before risky actions", writes: "Ask before anything that changes something", everything: "Ask before every action" };

export async function runConfigMenu(o: ConfigOptions): Promise<number> {
  const env = o.env ?? process.env;
  const io: Io = o.io ?? { input: process.stdin, output: process.stdout };
  const p = palette(env);
  const on = canAnimate(io.output, { ...env, DAEBOT_NO_SPLASH: undefined, CI: undefined });
  const dim = (s: string) => (on ? `${p.dim}${s}${p.reset}` : s);
  const ok = (s: string) => io.output.write(`${on ? `${p.accent}✓${p.reset}` : "✓"} ${s}\n\n`);
  const appHere = desktopAppPresent(env);
  let engine: { url: string; token: string; close: () => Promise<void> } | undefined;
  await playSplash({ out: io.output, env, version: o.version, quick: true, subtitle: "Settings" });
  try {
    for (;;) {
      const acct = terminalAccount(env);
      const term = readTerminalState(env);
      const desk = readSetup(env);
      const model = term.model ?? (appHere ? undefined : desk.model) ?? desk.model;
      const homeC = term.home ?? desk.home ?? "cloud";
      const dataDir = dataDirFor(acct, env);
      const bots = listBots(dataDir);
      const items: Choice<string>[] = [
        { label: `Account          ${acct ? acct.name || "MIND account" : "not signed in"}`, value: "account" },
        { label: `Model            ${model ?? `Daebot's default (${o.defaultModel})`}`, value: "model", disabled: !acct },
        { label: `Chats live       ${homeC === "computer" ? "This computer" : "MIND Cloud"}`, value: "home" },
        { label: `Local models     ${readLocalBase(dataDir) ?? "Ollama on this computer (default)"}`, value: "local" },
        { label: `Permissions      ${PERM_LABEL[readPermMode(dataDir)] ?? readPermMode(dataDir)}`, value: "perms" },
        { label: `Apps & connectors`, value: "apps", disabled: !acct },
        { label: `Bots             ${bots.length ? `${bots.length} in this account` : "none on this computer yet"}`, value: "bots" },
        { label: `Open the full Daebot app in your browser`, hint: "every setting: spend caps, routines, Studio, instructions", value: "full", disabled: !acct || !o.startEngine },
        { label: `Check for updates`, value: "update", disabled: !o.update },
        { label: `Done`, value: "done" },
      ];
      const pick = await select(io, "Daebot settings", items, 0, env);
      if (pick === "done") return 0;

      if (pick === "account") {
        const all = loadAccounts(env).accounts;
        const rows: Choice<string>[] = [
          ...all.filter((a) => a.id !== acct?.id).map((a) => ({ label: `Switch to ${a.name || a.id}`, value: `sw:${a.id}` })),
          { label: "Sign in to another MIND account", value: "add" },
          ...(acct && !appHere ? [{ label: `Sign out of ${acct.name || "this account"} on this computer`, value: "out" }] : []),
          { label: "Back", value: "back" },
        ];
        const a = await select(io, `Account${acct ? `: ${acct.name}` : ""}`, rows, 0, env);
        if (a.startsWith("sw:")) { saveTerminalState({ accountId: a.slice(3), model: null }, env); ok(`The terminal now uses ${all.find((x) => x.id === a.slice(3))?.name || "that account"}.${appHere ? " The Daebot app keeps its own account." : ""}`); }
        else if (a === "add") {
          const s = await signIn({ version: o.version, mindBaseUrl: o.mindBaseUrl, fetchImpl: o.fetchImpl }, io, env);
          if (s) {
            // On a computer with the desktop app, adding must not move the app's active account: remember the app's active one and keep it.
            const before = loadAccounts(env).active;
            const added = addAccount({ key: s.key, name: s.name }, env);
            if (appHere && before && before !== added.id) restoreActive(env, before);
            saveTerminalState({ accountId: added.id }, env);
            ok(`Signed in${added.name ? ` as ${added.name}` : ""}. The terminal uses this account now.`);
          }
        } else if (a === "out" && acct) {
          const sure = await select(io, `Sign out of ${acct.name || "this account"} on this computer?`, [{ label: "Sign out", value: true }, { label: "Cancel", value: false }], 1, env);
          if (sure) { removeAccount(env, acct.id); saveTerminalState({ accountId: null }, env); ok("Signed out. Run daebot to sign in again."); return 0; }
        }
        continue;
      }

      if (pick === "model" && acct) {
        io.output.write(dim("Looking for models on this computer and in your MIND plan...\n"));
        const [local, cloud] = await Promise.all([localModels({ fetchImpl: o.fetchImpl, env }), cloudModels({ key: acct.key, mindBaseUrl: o.mindBaseUrl, fetchImpl: o.fetchImpl })]);
        const rows: Choice<ModelRow | null>[] = [
          ...local.map((m) => ({ label: m.name, hint: m.hint, value: m })),
          ...cloud.filter((m) => m.allowed).slice(0, 60).map((m) => ({ label: m.name === m.id ? m.id : `${m.name}  ${m.id}`, hint: m.hint, value: m })),
          { label: `Daebot's default (${o.defaultModel})`, hint: "MIND picks", value: null },
        ];
        const at = Math.max(0, rows.findIndex((r) => r.value?.id === model));
        const m = await select(io, "Model", rows, at, env);
        saveTerminalState({ model: m ? m.id : null }, env);
        if (m?.local && m.base && m.base !== "http://127.0.0.1:11434") saveLocalBase(dataDir, m.base);
        ok(`Model: ${m ? m.id : "Daebot's default"}${m?.local ? " (this computer, free)" : ""}${appHere ? ". The Daebot app keeps its own model." : ""}`);
        continue;
      }

      if (pick === "home") {
        const pc = hostname().replace(/\.(local|lan|home)$/i, "").slice(0, 40) || "this computer";
        const h = await select(io, "Where should new chats live?", [
          { label: "MIND Cloud", hint: "synced to every device you use", value: "cloud" as const },
          { label: `This computer (${pc})`, hint: "stays here, private", value: "computer" as const },
        ], homeC === "computer" ? 1 : 0, env);
        saveTerminalState({ home: h }, env);
        ok(`New chats live on ${h === "cloud" ? "MIND Cloud" : `this computer (${pc})`}.`);
        continue;
      }

      if (pick === "local") {
        const v = await select(io, "Local model server", [
          { label: "Ollama on this computer", hint: "127.0.0.1:11434", value: "" },
          { label: "LM Studio on this computer", hint: "127.0.0.1:1234", value: "http://127.0.0.1:1234" },
          { label: "llama.cpp on this computer", hint: "127.0.0.1:8080", value: "http://127.0.0.1:8080" },
          { label: "Another address", hint: "e.g. http://192.168.1.20:11434", value: "custom" },
        ], 0, env);
        let base = v;
        if (v === "custom") { base = (await ask(io, "Address (http://host:port): ")).replace(/\/+$/, ""); if (!/^https?:\/\/[A-Za-z0-9.\-\[\]:]+$/.test(base)) { io.output.write("That is not an http address.\n\n"); continue; } }
        saveLocalBase(dataDir, base || undefined);
        ok(`Local models: ${base || "Ollama on this computer"}.`);
        continue;
      }

      if (pick === "perms") {
        const cur = readPermMode(dataDir);
        const m = await select(io, "Permissions (when Daebot asks you first)", [
          { label: PERM_LABEL.risky, hint: "sending, deleting, spending, public posts", value: "risky" },
          { label: PERM_LABEL.writes, hint: "every write, send or change", value: "writes" },
          { label: PERM_LABEL.everything, hint: "every tool call", value: "everything" },
        ], ["risky", "writes", "everything"].indexOf(cur), env);
        const { PermissionStore } = await import("../permissions/store.ts");
        new PermissionStore(dataDir, "owner").setMode(m as "risky" | "writes" | "everything");
        ok(`Permissions: ${PERM_LABEL[m]}. Per-chat bypass and your saved rules are in the full app.`);
        continue;
      }

      if (pick === "apps" && acct) {
        const { fetchIntegrations } = await import("../mind/integrations.ts");
        const r = await fetchIntegrations({ baseUrl: o.mindBaseUrl, key: acct.key, fetchImpl: o.fetchImpl });
        if (!r.ok) { io.output.write(`Could not read your apps: ${r.reason}.\n\n`); continue; }
        const conn = r.providers.filter((x) => x.connected);
        const rest = r.providers.filter((x) => !x.connected && x.configured !== false);
        io.output.write(`\n${on ? p.bold : ""}Connected to your MIND${on ? p.reset : ""}\n`);
        for (const x of conn) io.output.write(`  ${on ? p.accent : ""}●${on ? p.reset : ""} ${x.name}${x.account ? dim(`  ${x.account}`) : ""}${x.needsReconnect ? "  (reconnect needed)" : ""}\n`);
        if (!conn.length) io.output.write(dim("  none yet\n"));
        if (rest.length) io.output.write(dim(`\nAvailable: ${rest.map((x) => x.name).join(", ")}\n`));
        io.output.write(dim("Connect or manage apps in the full app (Open the full Daebot app), or at m-i-n-d.ai.\n\n"));
        await ask(io, dim("Enter to go back "));
        continue;
      }

      if (pick === "bots") {
        io.output.write("\n");
        if (!bots.length) io.output.write(dim(`No bots on this computer yet. Ask Daebot in chat ("make me a bot that...") or open the full app.${appHere ? "" : " Bots made on other devices arrive when chat syncs."}\n\n`));
        for (const b of bots) io.output.write(`  ● ${b.name}${dim(`  ${b.slug}${b.model ? ` · ${b.model}` : ""}`)}\n`);
        if (bots.length) io.output.write("\n");
        await ask(io, dim("Enter to go back "));
        continue;
      }

      if (pick === "full" && o.startEngine) {
        engine ??= await o.startEngine();
        openBrowser(`${engine.url}/?token=${engine.token}`);
        io.output.write(`The full Daebot app is open in your browser, running from this terminal (no desktop app needed).\n${dim(`If it did not open: ${engine.url} (sign-in link printed only here)`)}\n`);
        await ask(io, dim("Press Enter here when you're done with it (it closes) "));
        await engine.close().catch(() => {});
        engine = undefined;
        io.output.write("\n");
        continue;
      }

      if (pick === "update" && o.update) { await o.update(); io.output.write("\n"); continue; }
    }
  } catch (e) {
    if ((e as Error).message === "cancelled") { io.output.write("\n"); return 0; }
    throw e;
  } finally {
    if (engine) await engine.close().catch(() => {});
  }
}

function readLocalBase(dataDir: string): string | undefined {
  try { const j = JSON.parse(readFileSync(join(dataDir, "local-llm.json"), "utf8")); return typeof j?.base === "string" && j.base ? j.base : undefined; } catch { return undefined; }
}

/** Puts the desktop app's active account back after adding one from the terminal. */
function restoreActive(env: Env, id: string): void {
  const home = daebotHome(env);
  const p = join(home, "accounts.json");
  try {
    const j = JSON.parse(readFileSync(p, "utf8"));
    const a = (j.accounts ?? []).find((x: any) => x?.id === id);
    if (!a) return;
    j.active = id;
    writeJsonSecret(p, j);
    writeJsonSecret(join(home, "mind-key"), `${a.key}\n`, true);
  } catch { /* leave as is */ }
}

/** Removes an account from this computer (terminal-only installs). The mind-key mirror follows the new active account. */
function removeAccount(env: Env, id: string): void {
  const home = daebotHome(env);
  const p = join(home, "accounts.json");
  try {
    const j = JSON.parse(readFileSync(p, "utf8"));
    j.accounts = (j.accounts ?? []).filter((x: any) => x?.id !== id);
    if (j.active === id) j.active = j.accounts[0]?.id ?? null;
    writeJsonSecret(p, j);
    const next = j.accounts.find((x: any) => x.id === j.active);
    const mk = join(home, "mind-key");
    if (next) writeJsonSecret(mk, `${next.key}\n`, true);
    else if (existsSync(mk)) writeJsonSecret(mk, "", true);
  } catch { /* nothing signed in */ }
}

function writeJsonSecret(path: string, data: unknown, raw = false): void {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, raw ? String(data) : JSON.stringify(data), { mode: 0o600 });
  try { chmodSync(tmp, 0o600); } catch { /* fs without modes */ }
  renameSync(tmp, path);
}
