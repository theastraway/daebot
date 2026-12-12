// node --test scripts/prune-downloads.test.mjs
// Runs prune-downloads.sh against a fake "droplet" folder on this computer: ssh, rsync and df are small shims on PATH,
// so nothing reaches the real download server.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(here, "prune-downloads.sh");

function shims(dir) {
  const bin = join(dir, "bin");
  mkdirSync(bin);
  // ssh -i KEY -o A -o B HOST cmd... -> run cmd here
  writeFileSync(join(bin, "ssh"), `#!/usr/bin/env bash
while [ $# -gt 0 ]; do case "$1" in -i|-o) shift 2 ;; *) shift; break ;; esac; done
exec bash -c "$*"
`);
  // rsync -a --files-from=LIST -e "..." HOST:SRC/ DEST/ -> plain copies (FAKE_CORRUPT=name damages that copy)
  writeFileSync(join(bin, "rsync"), `#!/usr/bin/env bash
list=""; args=()
while [ $# -gt 0 ]; do case "$1" in --files-from=*) list="\${1#--files-from=}"; shift ;; -e) shift 2 ;; -*) shift ;; *) args+=("$1"); shift ;; esac; done
src="\${args[0]#*:}"; dst="\${args[1]}"
while IFS= read -r f; do mkdir -p "$dst/$(dirname "$f")"; cp "$src/$f" "$dst/$f"
  [ -n "\${FAKE_CORRUPT:-}" ] && [ "$(basename "$f")" = "$FAKE_CORRUPT" ] && echo damaged >> "$dst/$f"; done < "$list"
exit 0
`);
  writeFileSync(join(bin, "df"), `#!/usr/bin/env bash
printf 'Use%%\\n %s%%\\n' "\${FAKE_USED:-90}"
`);
  for (const f of ["ssh", "rsync", "df"]) chmodSync(join(bin, f), 0o755);
  return bin;
}

function droplet({ cliLatest = "0.3.97" } = {}) {
  const root = mkdtempSync(join(tmpdir(), "prune-"));
  const remote = join(root, "daebot");
  mkdirSync(remote);
  const versions = ["0.3.85", "0.3.86", "0.3.92", "0.3.93", "0.3.94", "0.3.95", "0.3.96"];
  for (const v of versions) {
    writeFileSync(join(remote, `Daebot-${v}-mac-universal.dmg`), `dmg ${v}`);
    writeFileSync(join(remote, `Daebot-Setup-${v}-x64.exe`), `exe ${v}`);
  }
  writeFileSync(join(remote, "Daebot-1.0.1.apk"), "android");
  writeFileSync(join(remote, "latest.yml"), "files:\n  - url: Daebot-Setup-0.3.96-x64.exe\npath: Daebot-Setup-0.3.96-x64.exe\n");
  writeFileSync(join(remote, "latest-mac.yml"), "files:\n  - url: Daebot-0.3.96-mac-universal.dmg\npath: Daebot-0.3.96-mac-universal.dmg\n");
  const cli = join(remote, "cli");
  for (const v of ["0.3.86", "0.3.87", "0.3.88", "0.3.92", "0.3.93", "0.3.94", "0.3.95", "0.3.97"]) {
    mkdirSync(join(cli, v), { recursive: true });
    writeFileSync(join(cli, v, "daebot-darwin-arm64"), `cli ${v}`);
    writeFileSync(join(cli, v, "manifest.json"), `{"version":"${v}"}`);
  }
  writeFileSync(join(cli, "latest.json"), `{\n  "version": "${cliLatest}",\n  "files": {}\n}\n`);
  return { root, remote, archive: join(root, "archive"), bin: shims(root) };
}

function prune(d, args = [], env = {}) {
  return spawnSync("bash", [SCRIPT, "--archive", d.archive, ...args], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${d.bin}:${process.env.PATH}`, DAEBOT_RELEASE_HOST: "root@fake", DAEBOT_SSH_KEY: "/dev/null", DAEBOT_REMOTE_DIR: d.remote, ...env },
  });
}

test("archives old installers and old CLI folders, keeps the newest 5, feed files, the apk and cli/latest.json", () => {
  const d = droplet();
  const r = prune(d);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /CLI versions to archive: 0\.3\.88 0\.3\.87 0\.3\.86/);
  assert.match(r.stdout, /all 10 copies match/);
  // installers: 0.3.85 and 0.3.86 gone from the server, archived byte for byte
  for (const v of ["0.3.85", "0.3.86"]) {
    assert.ok(!existsSync(join(d.remote, `Daebot-${v}-mac-universal.dmg`)));
    assert.equal(readFileSync(join(d.archive, `Daebot-${v}-mac-universal.dmg`), "utf8"), `dmg ${v}`);
  }
  for (const v of ["0.3.92", "0.3.96"]) assert.ok(existsSync(join(d.remote, `Daebot-${v}-mac-universal.dmg`)));
  assert.ok(existsSync(join(d.remote, "Daebot-1.0.1.apk")));
  assert.ok(existsSync(join(d.remote, "latest.yml")));
  // CLI: the three oldest folders are archived and removed; the newest 5 and latest.json stay
  for (const v of ["0.3.86", "0.3.87", "0.3.88"]) {
    assert.ok(!existsSync(join(d.remote, "cli", v)), `cli/${v} should be removed`);
    assert.equal(readFileSync(join(d.archive, "cli", v, "daebot-darwin-arm64"), "utf8"), `cli ${v}`);
    assert.ok(existsSync(join(d.archive, "cli", v, "manifest.json")));
  }
  assert.deepEqual(readdirSync(join(d.remote, "cli")).sort(), ["0.3.92", "0.3.93", "0.3.94", "0.3.95", "0.3.97", "latest.json"]);
});

test("the CLI version cli/latest.json names is never pruned, even when it is old", () => {
  const d = droplet({ cliLatest: "0.3.86" });
  const r = prune(d);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(existsSync(join(d.remote, "cli", "0.3.86", "daebot-darwin-arm64")));
  assert.ok(!existsSync(join(d.remote, "cli", "0.3.87")));
});

test("--if-above: at or under the line nothing is touched", () => {
  const d = droplet();
  const r = prune(d, ["--if-above", "80"], { FAKE_USED: "80" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /at or under 80%: nothing to prune/);
  assert.ok(existsSync(join(d.remote, "cli", "0.3.86")));
  assert.ok(!existsSync(d.archive));
});

test("--dry-run lists CLI files but removes nothing", () => {
  const d = droplet();
  const r = prune(d, ["--dry-run"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /cli\/0\.3\.86\/daebot-darwin-arm64/);
  assert.ok(existsSync(join(d.remote, "cli", "0.3.86", "daebot-darwin-arm64")));
  assert.ok(existsSync(join(d.remote, "Daebot-0.3.85-mac-universal.dmg")));
});

test("a copy that does not match the server stops the run with nothing removed", () => {
  const d = droplet();
  const r = prune(d, [], { FAKE_CORRUPT: "daebot-darwin-arm64" });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /MISMATCH: cli\/0\.3\.8[678]\/daebot-darwin-arm64/);
  assert.ok(existsSync(join(d.remote, "cli", "0.3.86", "daebot-darwin-arm64")));
  assert.ok(existsSync(join(d.remote, "Daebot-0.3.85-mac-universal.dmg")));
});

test("a server with no cli/ folder still prunes installers", () => {
  const d = droplet();
  spawnSync("rm", ["-rf", join(d.remote, "cli")]);
  const r = prune(d);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /CLI/);
  assert.ok(!existsSync(join(d.remote, "Daebot-0.3.85-mac-universal.dmg")));
});
