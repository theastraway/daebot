// "Use Daebot from the terminal": one click puts a `daebot` command on the person's PATH.
//
// The command is a tiny launcher (a shell script, or daebot.cmd on Windows) that runs the Daebot CLI bundled inside the app. The app writes the
// current binary's path to ~/.daebot/cli-path on every launch, so the command keeps working after auto-updates and app moves. A Linux AppImage
// is mounted at a temporary path while it runs, so there the binary is copied to ~/.daebot/bin first and that copy is recorded.
// The CLI reads the account, model and data location chosen in the app itself (agent/src/desktop-settings.ts): no environment variables.
//
// Where it goes:
//   Mac, Linux: /usr/local/bin when this user can write there and it is on the login shell's PATH (no shell file is touched), else
//               ~/.local/bin, plus one PATH line in the shell's startup file when that folder is not on PATH yet.
//   Windows:    %USERPROFILE%\.daebot\bin\daebot.cmd, and that folder is added to the user's PATH (HKCU, no admin).
// Never destructive: a `daebot` that Daebot did not write is moved aside to `daebot.before-daebot`, never deleted.
// The one-line installer (daebot.live/install.sh, install.ps1) puts the standalone command at ~/.local/bin/daebot (Windows:
// %LOCALAPPDATA%\Daebot\bin\daebot.exe) and records it in ~/.daebot/cli-install.json. That command reads the same account, model and data
// location as this app, so when it is there the app leaves it alone: no shim on top of it, nothing moved aside.
import { execFile } from "node:child_process";
import { accessSync, chmodSync, constants, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync, appendFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { desktopHome } from "./config.mjs";

export const SHIM_MARK = "daebot-terminal-shim v1";
export const RC_MARK = "# Added by Daebot: the `daebot` terminal command";
export const COMMAND = "daebot";

export const cliPathFile = (env = process.env) => join(desktopHome(env), "cli-path");
export const installRecordFile = (env = process.env) => join(desktopHome(env), "cli-install.json");

/** The standalone command the one-line installer put on this computer, when it is still there. Never throws. */
export function standaloneCommand({ env = process.env, io = { readFileSync, existsSync } } = {}) {
  try {
    const j = JSON.parse(io.readFileSync(installRecordFile(env), "utf8"));
    const p = typeof j?.path === "string" ? j.path.trim() : "";
    return p && io.existsSync(p) ? p : undefined;
  } catch { return undefined; }
}

/** The folder the command goes in, before any PATH decision (see chooseDir). */
export function userBinDir({ platform = process.platform, env = process.env } = {}) {
  const home = env.HOME || env.USERPROFILE || homedir();
  return platform === "win32" ? join(desktopHome(env), "bin") : join(home, ".local", "bin");
}

export const shimName = (platform = process.platform) => (platform === "win32" ? "daebot.cmd" : "daebot");

/** The launcher script. `cliPath` is the absolute path of the cli-path file (baked in, so a DAEBOT_HOME override keeps working). */
export function shimText({ platform = process.platform, cliPath, userProfile }) {
  if (platform === "win32") {
    // The file is ASCII: a path under the profile is written as %USERPROFILE%\... so a name like José never has to survive cmd's OEM code page,
    // and the UTF-8 cli-path file is read with the code page switched to UTF-8 (then put back).
    const up = (userProfile ?? "").replace(/[\\/]+$/, "");
    const rel = up && cliPath.toLowerCase().startsWith(up.toLowerCase() + "\\") ? `%USERPROFILE%${cliPath.slice(up.length)}` : cliPath;
    return [
      "@echo off",
      `rem ${SHIM_MARK}. Installed by the Daebot app (Settings, Setup and terminal). Runs the Daebot command bundled in the app,`,
      "rem on the account, model and data location chosen in the app. Delete this file to remove it.",
      "setlocal",
      `set "DAEBOT_CLI_PATH_FILE=${rel}"`,
      'set "P="',
      'for /f "tokens=2 delims=:." %%c in (\'chcp\') do set "DAEBOT_CP=%%c"',
      "chcp 65001 >nul",
      'if exist "%DAEBOT_CLI_PATH_FILE%" set /p P=<"%DAEBOT_CLI_PATH_FILE%"',
      'if defined DAEBOT_CP chcp %DAEBOT_CP% >nul',
      'if not defined P goto missing',
      'if not exist "%P%" goto missing',
      '"%P%" %*',
      "exit /b %ERRORLEVEL%",
      ":missing",
      "echo daebot: open the Daebot app once (it finishes setting up this command). Get it at https://daebot.live/download 1>&2",
      "exit /b 127",
      "",
    ].join("\r\n");
  }
  const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
  return [
    "#!/bin/sh",
    `# ${SHIM_MARK}. Installed by the Daebot app (Settings > Setup and terminal). Runs the Daebot command bundled in the app,`,
    "# on the account, model and data location chosen in the app. Delete this file to remove it.",
    `f=${q(cliPath)}`,
    'p=""',
    '[ -r "$f" ] && p="$(head -n 1 "$f")"',
    'if [ ! -x "$p" ]; then',
    '  a="$(uname -m)"; [ "$a" = "x86_64" ] && a=x64; [ "$a" = "aarch64" ] && a=arm64',
    '  for c in "/Applications/Daebot.app/Contents/Resources/bin/daebot-darwin-$a" "$HOME/Applications/Daebot.app/Contents/Resources/bin/daebot-darwin-$a" "/opt/Daebot/resources/bin/daebot-linux-$a"; do',
    '    if [ -x "$c" ]; then p="$c"; break; fi',
    "  done",
    "fi",
    'if [ ! -x "$p" ]; then',
    '  echo "daebot: open the Daebot app once (it finishes setting up this command). Get it at https://daebot.live/download" >&2',
    "  exit 127",
    "fi",
    'exec "$p" "$@"',
    "",
  ].join("\n");
}

const isOurs = (path, read = readFileSync) => { try { return read(path, "utf8").includes(SHIM_MARK); } catch { return false; } };

/**
 * Records where the CLI binary is (called on every launch). AppImage: copies the binary out of the temporary mount first (only when it changed).
 * Returns the recorded path, or null when there is no bundled binary (development runs).
 */
export function recordCliPath({ binaryPath, version = "", env = process.env, platform = process.platform, io = { existsSync, mkdirSync, copyFileSync, chmodSync, statSync, writeFileSync, renameSync, readFileSync } } = {}) {
  if (!binaryPath) return null;
  let path = binaryPath;
  if (platform === "linux" && env.APPIMAGE) {
    const dir = join(desktopHome(env), "bin");
    const dest = join(dir, basename(binaryPath));
    // The copy is current only when it came from this exact app version (AppImage file times are not reliable).
    const stamp = `${dest}.version`;
    let same = false;
    try { same = !!version && io.readFileSync(stamp, "utf8").trim() === version && io.statSync(dest).size === io.statSync(binaryPath).size; } catch { /* not copied yet */ }
    if (!same) {
      io.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const tmp = `${dest}.${process.pid}.tmp`;
      io.copyFileSync(binaryPath, tmp);
      io.chmodSync(tmp, 0o755);
      io.renameSync(tmp, dest);
      if (version) io.writeFileSync(stamp, `${version}\n`, { mode: 0o644 });
    }
    path = dest;
  }
  const f = cliPathFile(env);
  io.mkdirSync(dirname(f), { recursive: true, mode: 0o700 });
  const tmp = `${f}.${process.pid}.tmp`;
  io.writeFileSync(tmp, `${path}\n`, { mode: 0o644 });
  io.renameSync(tmp, f);
  return path;
}

/** The PATH a new terminal gets: the login shell's (an app opened from the Dock or Finder has a much shorter one). Never throws. */
export function loginShellPath({ env = process.env, platform = process.platform, run = execFile } = {}) {
  if (platform === "win32") return Promise.resolve(env.Path ?? env.PATH ?? "");
  const shell = env.SHELL && existsSync(env.SHELL) ? env.SHELL : platform === "darwin" ? "/bin/zsh" : "/bin/sh";
  return new Promise((resolve) => {
    // stdin is /dev/null so a startup prompt (an "update now?" question) cannot hold the probe until the timeout.
    run("/bin/sh", ["-c", 'exec "$0" -ilc \'printf "\\n__DAEBOT_PATH__%s\\n" "$PATH"\' </dev/null', shell], { timeout: 6000, env: { ...env, DAEBOT_PATH_PROBE: "1" } }, (err, stdout) => {
      const m = /__DAEBOT_PATH__(.*)/.exec(String(stdout ?? ""));
      resolve(m ? m[1].trim() : env.PATH ?? "");
    });
  });
}

const onPath = (pathStr, dir, sep = delimiter) => String(pathStr ?? "").split(sep).filter(Boolean).some((d) => d.replace(/[\\/]+$/, "") === dir.replace(/[\\/]+$/, ""));

function writable(dir) { try { accessSync(dir, constants.W_OK); return true; } catch { return false; } }

/** Where to put the command: /usr/local/bin when writable and already on PATH (Mac, Linux), else the user's own bin folder. */
export function chooseDir({ platform = process.platform, env = process.env, pathStr, canWrite = writable } = {}) {
  if (platform !== "win32" && onPath(pathStr, "/usr/local/bin") && canWrite("/usr/local/bin")) return { dir: "/usr/local/bin", needsPath: false };
  const dir = userBinDir({ platform, env });
  return { dir, needsPath: !onPath(pathStr, dir, platform === "win32" ? ";" : ":") };
}

/** The startup files to add the PATH line to, for this person's shell. */
export function rcFilesFor({ env = process.env, platform = process.platform } = {}) {
  const home = env.HOME || homedir();
  const sh = basename(env.SHELL || (platform === "darwin" ? "/bin/zsh" : "/bin/bash"));
  if (sh === "zsh") return [join(home, ".zshrc")];
  if (sh === "bash") return platform === "darwin" ? [join(home, ".bash_profile"), join(home, ".bashrc")] : [join(home, ".bashrc"), join(home, ".profile")];
  if (sh === "fish") return [join(home, ".config", "fish", "conf.d", "daebot.fish")];
  return [join(home, ".profile")];
}

export function rcLine(file, dir, home) {
  const rel = home && dir.startsWith(home + "/") ? `$HOME${dir.slice(home.length)}` : dir;
  if (file.endsWith(".fish")) return `${RC_MARK}\nfish_add_path -g "${rel}"\n`;
  return `\n${RC_MARK}\nexport PATH="${rel}:$PATH"\n`;
}

/** Adds the folder to the Windows user PATH (HKCU\Environment), keeping what is there. Resolves true when it changed. */
export function addWindowsUserPath(dir, { run = execFile } = {}) {
  // The folder travels in an environment variable, never in the command text.
  // Read and write the raw registry value (REG_EXPAND_SZ) so entries like %USERPROFILE%\... stay variables; a dummy user variable set through
  // .NET then broadcasts WM_SETTINGCHANGE so new terminals see the change.
  const script = "$d=$env:DAEBOT_BIN_DIR; $k=Get-Item -LiteralPath 'HKCU:\\Environment'; " +
    "$p=$k.GetValue('Path','',[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames); if(-not $p){$p=''}; " +
    "$parts=@($p.Split(';') | Where-Object { $_ -ne '' }); if($parts -contains $d){ 'present' } else { " +
    "Set-ItemProperty -LiteralPath 'HKCU:\\Environment' -Name 'Path' -Type ExpandString -Value (($parts + $d) -join ';'); " +
    "[Environment]::SetEnvironmentVariable('DAEBOT_PATH_REFRESH','1','User'); [Environment]::SetEnvironmentVariable('DAEBOT_PATH_REFRESH',$null,'User'); 'added' }";
  return new Promise((resolve, reject) => {
    run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { timeout: 20000, env: { ...process.env, DAEBOT_BIN_DIR: dir }, windowsHide: true }, (err, stdout) => {
      if (err) return reject(new Error("Could not add Daebot to your PATH."));
      resolve(String(stdout).includes("added"));
    });
  });
}

/** What Settings shows: installed or not, where, and whether a new terminal finds it. */
export async function terminalStatus({ env = process.env, platform = process.platform, pathStr, run } = {}) {
  const p = pathStr ?? (await loginShellPath({ env, platform, run }));
  const candidates = [...new Set([platform !== "win32" ? "/usr/local/bin" : null, userBinDir({ platform, env })].filter(Boolean))];
  const found = standaloneCommand({ env }) ?? candidates.map((d) => join(d, shimName(platform))).find((f) => isOurs(f));
  let cli = "";
  try { cli = readFileSync(cliPathFile(env), "utf8").trim(); } catch { /* app not recorded yet */ }
  return {
    installed: !!found,
    path: found ?? "",
    onPath: found ? onPath(p, dirname(found), platform === "win32" ? ";" : ":") : false,
    cliReady: (!!cli && existsSync(cli)) || !!standaloneCommand({ env }),
    command: COMMAND,
  };
}

/**
 * Installs (or repairs) the command. Returns { ok, path, dir, pathAdded, rcFiles, newTerminal } or { ok:false, error }.
 * newTerminal: the person has to open a new terminal window (or run the printed line) before `daebot` is found.
 */
export async function installTerminalCommand({ env = process.env, platform = process.platform, run, canWrite, io = { existsSync, mkdirSync, writeFileSync, chmodSync, renameSync, readFileSync, appendFileSync } } = {}) {
  try {
    const pathStr = await loginShellPath({ env, platform, run });
    // Installed with the one-line installer: that command is the terminal command already. Never shadow it or move it aside.
    const standalone = standaloneCommand({ env, io: { readFileSync: io.readFileSync, existsSync: io.existsSync } });
    if (standalone) {
      const sdir = dirname(standalone);
      const visible = onPath(pathStr, sdir, platform === "win32" ? ";" : ":");
      return { ok: true, path: standalone, dir: sdir, pathAdded: false, rcFiles: [], newTerminal: !visible, command: COMMAND, standalone: true };
    }
    const { dir, needsPath } = chooseDir({ platform, env, pathStr, canWrite });
    io.mkdirSync(dir, { recursive: true });
    const target = join(dir, shimName(platform));
    if (io.existsSync(target) && !isOurs(target, io.readFileSync)) {
      const aside = `${target}.before-daebot`;
      if (!io.existsSync(aside)) io.renameSync(target, aside);
    }
    const tmp = `${target}.${process.pid}.tmp`;
    io.writeFileSync(tmp, shimText({ platform, cliPath: cliPathFile(env), userProfile: env.USERPROFILE }), { mode: 0o755 });
    if (platform !== "win32") io.chmodSync(tmp, 0o755);
    io.renameSync(tmp, target);
    const rcFiles = [];
    let pathAdded = false;
    if (needsPath) {
      if (platform === "win32") {
        pathAdded = await addWindowsUserPath(dir, { run });
      } else {
        const home = env.HOME || homedir();
        for (const f of rcFilesFor({ env, platform })) {
          let cur = "";
          try { cur = io.readFileSync(f, "utf8"); } catch { /* new file */ }
          if (cur.includes(RC_MARK)) continue;
          io.mkdirSync(dirname(f), { recursive: true });
          io.appendFileSync(f, rcLine(f, dir, home));
          rcFiles.push(f);
          pathAdded = true;
        }
      }
    }
    return { ok: true, path: target, dir, pathAdded, rcFiles, newTerminal: needsPath, command: COMMAND };
  } catch (e) {
    const code = String(e?.code ?? "");
    return { ok: false, error: code === "EACCES" || code === "EPERM" ? "Daebot could not write to that folder on this computer." : String(e?.message ?? e).slice(0, 200) };
  }
}
