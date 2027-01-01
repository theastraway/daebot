# Releasing Daebot from any machine

One page. Any Mac, Windows or Linux laptop with the repo can build; the secrets are environment variables, never files in the repo.
The values live in the MIND document titled **"Daebot release signing kit"** (query MIND for that title). Names only below.

## 1. Prerequisites (once per machine)
- Node 22.18+, `bun` (`curl -fsSL https://bun.sh/install | bash`), `gh` logged in with push rights to `theastraway/daebot`.
- Mac builds: a Mac with Xcode command line tools (`xcode-select --install`).
- Publishing: the droplet SSH key at `~/.ssh/droplet_170_key` (chmod 600) or `DAEBOT_SSH_KEY=<path>`, reaching the host in `DAEBOT_RELEASE_HOST` (set in the release kit `env.sh`).
- `cd agent && bun install && cd desktop && npm install`

## 2. Environment variables (set the ones for the platform you build)
| Platform | Names | Notes |
|---|---|---|
| Mac code signing | `DAEBOT_SIGN=1`, `CSC_LINK` (path or base64 of the Developer ID `.p12`), `CSC_KEY_PASSWORD`, `CSC_IDENTITY_AUTO_DISCOVERY=false` (use only the `.p12`, never a keychain cert) | Skip `CSC_LINK` only on a Mac whose keychain already holds "Developer ID Application: ANTHONY JOSEPH CONTI (VJ44THJ238)". |
| Mac kit keychain (the M5 operator guard) | `DAEBOT_SIGN_KEYCHAIN=<unlocked kit keychain path>` + `DAEBOT_SIGN_HASH=<sha1>`, and no `CSC_LINK` | codesign then always gets `--keychain` (app via `scripts/mac-sign.cjs`, DMG via `scripts/notarize-dmg.mjs`, which signs it before notarizing because electron-builder has no keychain file to pass). Never the login keychain, never a temp keychain, so no dialog can appear. |
| Mac notarization (first that is complete wins) | `APPLE_API_KEY` (path to `AuthKey_XXXX.p8`) or `APPLE_API_KEY_BASE64`, plus `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` | then `APPLE_ID` + `APPLE_APP_SPECIFIC_PASSWORD` + `APPLE_TEAM_ID`, then the `MINDNotarize` keychain profile. Add `DAEBOT_NOTARIZE_STRICT=1` for a release so a failed notarization fails the build. |
| Windows | `DAEBOT_WIN_SIGN=jsign`, `DAEBOT_WIN_SIGN_CMD=$HOME/.claude/scripts/azure-win-sign.sh` (on the M5) | Signed on the Mac with Azure Artifact Signing, profile `astra-ai-public` (`agent/DEPLOY.md`). Without them the build is unsigned, and `publish-release.sh` refuses to upload it: every `.exe` must pass `scripts/check-win-signature.mjs` (signer CN=Astra AI, Microsoft ID Verified CS issuer, timestamped), so SmartScreen and antivirus reputation keeps building on one identity. `--allow-unsigned-windows` skips the check for an emergency Anthony orders. `DAEBOT_WIN_SIGN=azure` + 7 Azure vars is the Windows-host variant. |
| Linux | none | AppImage + deb, unsigned. |
| Private skills | `DAEBOT_PRIVATE_SKILLS_DIR` | The `skills/` folder of a checkout of the private `theastraway/daebot-skills-private` repo (client-specific skills). `scripts/build-bin.mjs` embeds them; preflight fails without it. |
| Public guard | `DAEBOT_PUBLIC_DENYLIST` (optional) | `agent/desktop/scripts/check-public.mjs` runs in preflight and at the top of `publish-release.sh`; it fails on live secrets, gitleaks hits outside tests, and any line matching the private denylist (default `~/code/daebot-skills-private/public-denylist.txt`). |
| Release host | `DAEBOT_RELEASE_HOST` | `user@host` of the download droplet. Kept in the release kit `env.sh`, never in this repo. |
| Publish | `DAEBOT_SSH_KEY` (optional), `MIND_API_KEY` (or `~/.daebot/mind-key`) | MIND registry needs an admin `mind_` key. |

### Fresh machine from the kit
The MIND document **"Daebot release signing kit"** holds the Developer ID `.p12` (base64), its password, the App Store Connect `.p8` (base64), its key id and issuer, and the droplet SSH key (base64). Decode on a Mac with `base64 -D`:
```
mkdir -p ~/.daebot-kit ~/.appstoreconnect/private_keys && chmod 700 ~/.daebot-kit
base64 -D > ~/.daebot-kit/devid.p12 <<< "<p12 base64 line from the kit>"
base64 -D > ~/.appstoreconnect/private_keys/AuthKey_<KEYID>.p8 <<< "<p8 base64 line from the kit>"
base64 -D > ~/.ssh/droplet_170_key <<< "<ssh key base64 line from the kit>" && chmod 600 ~/.ssh/droplet_170_key
export CSC_LINK=~/.daebot-kit/devid.p12 CSC_KEY_PASSWORD=<password from the kit> CSC_IDENTITY_AUTO_DISCOVERY=false
export APPLE_API_KEY=~/.appstoreconnect/private_keys/AuthKey_<KEYID>.p8 APPLE_API_KEY_ID=<KEYID> APPLE_API_ISSUER=<issuer from the kit>
```
Never commit these files or paste the values into a PR, chat or log.
If a machine holds several certificates with the same name (stale ones, or leftover throwaway keychains from an interrupted build: `security list-keychains -d user`), set `DAEBOT_SIGN_HASH=<sha1 of the one to use>` (`security find-identity -v -p codesigning`).
Apple's notary service can take 10 to 60+ minutes; the build waits for it. A first submission with a brand-new certificate can be slower.

## 3. Preflight (always run it first)
```
cd agent/desktop
node scripts/release-preflight.mjs --upload     # --platform mac|win|linux|all, --skip-network
```
It prints which inputs this machine has (never the secret values) and exits 1 with exact fix steps if a required one is missing.

## 4. Build
```
cd agent/desktop
DAEBOT_SIGN=1 DAEBOT_NOTARIZE_STRICT=1 npm run dist:mac     # signed + notarized + stapled universal dmg and zip
DAEBOT_WIN_SIGN=jsign DAEBOT_WIN_SIGN_CMD=$HOME/.claude/scripts/azure-win-sign.sh npm run dist:win   # NSIS x64 then arm64 (one arch per run), signed, then writes latest.yml + latest-arm64.yml from the final exes
npm run dist:linux                                          # AppImage + deb
```
Output is `agent/desktop/dist/`. Bump `version` in `agent/package.json` and `agent/desktop/package.json` first.
Check a Mac build before publishing: `spctl -a -vv dist/mac-universal/Daebot.app` must say `accepted`, `source=Notarized Developer ID`;
`xcrun stapler validate dist/mac-universal/Daebot.app` must pass. An `adhoc` signature means signing did not run: do not publish it.
The disk image is notarized and stapled too: `dist:mac` ends with `node scripts/notarize-dmg.mjs dist`, which submits the signed DMG
to Apple, staples it and re-hashes the DMG entry in `latest-mac.yml` (stapling changes its bytes). Check it before publishing:
`xcrun stapler validate dist/Daebot-<v>-mac-universal.dmg` must pass and `spctl -a -t open --context context:primary-signature -vv dist/Daebot-<v>-mac-universal.dmg`
must say `accepted`, `source=Notarized Developer ID`. Releases up to 0.3.80 shipped a notarized app inside an unstapled DMG.
After the `--prepackaged` recovery below, run `DAEBOT_SIGN=1 node scripts/notarize-dmg.mjs dist` yourself.

**If the build dies at the DMG step after notarization succeeded** (for example `codesign: no identity found`), do not re-notarize. The app in `dist/mac-universal/Daebot.app` is already notarized and stapled, so re-package from it (point at the `.app`, not the folder):
```
DAEBOT_SIGN=1 DAEBOT_SIGN_HASH=<sha1 of the cert> npx electron-builder --config electron-builder.config.mjs --mac --universal --prepackaged dist/mac-universal/Daebot.app --publish never
```
This writes the zip, DMG, blockmaps and `latest-mac.yml` without touching the app. Re-check `spctl` / `stapler validate` on the app inside both the zip and the DMG before uploading.

## 5. Upload, feed files, registry
```
agent/desktop/scripts/publish-release.sh agent/desktop/dist <version> --notes "..." --dry-run   # then again without --dry-run
```
`latest.yml` names ONLY `Daebot-Setup-<v>-x64.exe` and `latest-arm64.yml` ONLY `Daebot-Setup-<v>-arm64.exe` (the combined installer is no longer built or referenced); `dist:win` writes both from the final exes via `scripts/write-win-feeds.mjs`. Never hand-edit or copy one feed over another. The script uploads the exes, their blockmaps and the feeds. Re-running it with `--force` is needed to overwrite the previous version's feeds.
The script runs the feed integrity check twice and stops on a mismatch: before uploading (`check-feeds.mjs --dir <dist>`) and after uploading (`check-feeds.mjs` against the live URL).
It uploads to `$DAEBOT_RELEASE_HOST:/var/www/evie/download/daebot` (public `https://download.m-i-n-d.ai/download/daebot/`), including the
four electron-updater feeds `latest-mac.yml`, `latest.yml`, `latest-arm64.yml`, `latest-linux.yml` and the `.blockmap` files (a feed that
is not flipped never reaches an installed app), and registers each platform and arch in the MIND registry.

**Disk room.** Each release is about 1.2 GB on the droplet (48 GB disk). Before uploading, the script runs
`agent/desktop/scripts/prune-downloads.sh --if-above 85`: above 85% used it copies every Daebot desktop file older than the newest
5 versions to `~/Archive/daebot-releases` on this Mac, checks each copy's sha256 against the server, and only then removes it
from the droplet. The CLI builds get the same treatment: `cli/<version>/` folders older than the newest 5 (about 640 MB
each) go to `~/Archive/daebot-releases/cli/<version>/`, and the version `cli/latest.json` names always stays. Files a live feed
names, the Android apk and the `_backup-*` folders are never touched. The M5 also runs it nightly at 04:30 ET with `--if-above 80`
(launchd `com.ajc.droplet-prune`). Run it by hand with
`--dry-run` to see the list. On the droplet, `/etc/cron.d/download-disk-guard` runs `droplet/download-disk-guard.sh` hourly and
logs a MIND entry plus one high-priority to-do (at most once a day) when the disk is above 85%; its MIND key lives in
`/etc/download-guard.env` (600).

## 5b. The terminal command (one-line install)
Every release also publishes the standalone `daebot` command that `curl -fsSL https://daebot.live/install.sh | bash` and
`irm https://daebot.live/install.ps1 | iex` install, and that `daebot update` reads. Same release-kit environment as the desktop build:
```
cd agent && node scripts/release-cli.mjs --upload
```
On a Mac where codesign must not search the login keychain (the M5 operator guard), unlock the kit keychain with `security unlock-keychain -p` and set `DAEBOT_SIGN_KEYCHAIN=<kit keychain path>` plus `DAEBOT_SIGN_HASH=<sha1>`; the script then signs with `--keychain`.
It builds all six targets (Mac arm64/x64, Linux x64/arm64, Windows x64/arm64) into `agent/dist/cli/<version>/`, signs the two Mac binaries
(Developer ID, hardened runtime, `scripts/cli-entitlements.plist`) and notarizes them (a bare binary cannot be stapled; Gatekeeper checks the
ticket online), writes `manifest.json` (sha256 + size per file), uploads to `/var/www/evie/download/daebot/cli/<version>/`, checks every sha256
on the server, and only then replaces `cli/latest.json`. Verify:
```
curl -s https://download.m-i-n-d.ai/download/daebot/cli/latest.json        # names the new version
curl -fsSL https://daebot.live/install.sh | DAEBOT_HOME=/tmp/dbt HOME=/tmp/dbt bash && /tmp/dbt/.local/bin/daebot --version
```

## 6. releases.json PR and verify
```
node agent/scripts/release-manifest.mjs agent/desktop/dist <version>     # fills agent/web/download/releases.json
```
Open the PR, merge it (`python3 ~/code/mac-ops/merge-guard.py theastraway/daebot <pr>`), let daebot.live deploy. Then verify:
**the post-upload feed check passes** (run it by hand any time, it is the gate for calling a release live):
```
cd agent/desktop && node scripts/check-feeds.mjs --expect-version <version>      # live feeds; same as: npm run check:feeds -- --expect-version <version>
```
It downloads every file named by `latest.yml`, `latest-arm64.yml`, `latest-mac.yml` and `latest-linux.yml` from `https://download.m-i-n-d.ai/download/daebot/`,
compares sha512 and size, and exits 1 with a FEED CHECK FAILED banner on any mismatch, 404, wrong-version file name, or an x64 feed naming an arm64 file (or the reverse). Its tests: `node --test scripts/check-feeds.test.mjs`.
Why: on 2026-11-14 two Windows builds wrote the same exe names, `latest.yml` kept the first build's sha512, electron-updater rejected the download and Windows x64 stayed on 0.3.46.
Then: `curl -sIL https://download.m-i-n-d.ai/download/daebot/<file>` is 200 with the right `content-length`; the server's four `latest*.yml` name
the new version; `node agent/desktop/scripts/verify-feed.cjs` shows the update offered to the previous version; `daebot.live/download` shows it.
No GitHub Actions: nothing here runs in CI.
