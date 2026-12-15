#!/usr/bin/env bash
# Daebot terminal installer for Mac and Linux.
#
#   curl -fsSL https://daebot.live/install.sh | bash
#
# Downloads the standalone `daebot` command for this computer from download.m-i-n-d.ai, checks its sha256 against the release manifest,
# installs it at ~/.local/bin/daebot, adds ~/.local/bin to your shell's PATH only if it is missing, and records the install in
# ~/.daebot/cli-install.json (the Daebot desktop app reads that and leaves this command alone). Nothing needs sudo.
# Then type `daebot`: the first run signs you in with MIND, picks a model and where your chats live.
#
# Options (environment): DAEBOT_CLI_MANIFEST=<url> another manifest (testing), DAEBOT_HOME=<dir> another Daebot home.
set -euo pipefail

MANIFEST="${DAEBOT_CLI_MANIFEST:-https://download.m-i-n-d.ai/download/daebot/cli/latest.json}"
BIN_DIR="$HOME/.local/bin"
TARGET="$BIN_DIR/daebot"
DAEBOT_DIR="${DAEBOT_HOME:-$HOME/.daebot}"
SHIM_MARK="daebot-terminal-shim v1"
RC_MARK="# Added by Daebot: the \`daebot\` terminal command"

if [ -t 1 ]; then B=$'\033[1m'; D=$'\033[2m'; O=$'\033[38;5;209m'; R=$'\033[0m'; else B=""; D=""; O=""; R=""; fi
say() { printf '%s\n' "$*"; }
die() { printf 'daebot install: %s\n' "$*" >&2; exit 1; }

# ---- which build
case "$(uname -s)" in
  Darwin) OS=darwin ;;
  Linux) OS=linux ;;
  *) die "this script is for Mac and Linux. On Windows run in PowerShell: irm https://daebot.live/install.ps1 | iex (or daebot.m-i-n-d.ai/install.ps1 if daebot.live is blocked)" ;;
esac
case "$(uname -m)" in
  x86_64|amd64) ARCH=x64 ;;
  arm64|aarch64) ARCH=arm64 ;;
  *) die "unsupported processor $(uname -m)." ;;
esac
# An Intel shell under Rosetta on Apple silicon still gets the native build.
if [ "$OS" = darwin ] && [ "$ARCH" = x64 ] && [ "$(sysctl -in sysctl.proc_translated 2>/dev/null || echo 0)" = 1 ]; then ARCH=arm64; fi
KEY="$OS-$ARCH"

fetch() { # url outfile
  if command -v curl >/dev/null 2>&1; then curl -fsSL --retry 3 -o "$2" "$1"
  elif command -v wget >/dev/null 2>&1; then wget -q -O "$2" "$1"
  else die "needs curl or wget."; fi
}
sha256() {
  if command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | cut -d' ' -f1
  elif command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  else die "needs shasum or sha256sum to check the download."; fi
}

say ""
say "${B}Installing Daebot${R} ${D}($KEY)${R}"

TMPD="$(mktemp -d 2>/dev/null || mktemp -d -t daebot)"
trap 'rm -rf "$TMPD"' EXIT
fetch "$MANIFEST" "$TMPD/latest.json" || die "could not reach the download server. Check your connection and try again."

# The manifest keeps each build on one line: "darwin-arm64": {"url": "...", "sha256": "...", "size": 123}
LINE="$(grep -E "\"$KEY\"[[:space:]]*:" "$TMPD/latest.json" | head -n 1 || true)"
[ -n "$LINE" ] || die "there is no Daebot terminal build for $KEY yet."
VERSION="$(sed -nE 's/.*"version"[[:space:]]*:[[:space:]]*"([0-9]+\.[0-9]+\.[0-9]+)".*/\1/p' "$TMPD/latest.json" | head -n 1)"
URL="$(printf '%s' "$LINE" | sed -nE 's/.*"url"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/p')"
SUM="$(printf '%s' "$LINE" | sed -nE 's/.*"sha256"[[:space:]]*:[[:space:]]*"([0-9a-fA-F]{64})".*/\1/p' | tr 'A-F' 'a-f')"
[ -n "$URL" ] && [ -n "$SUM" ] && [ -n "$VERSION" ] || die "the release list is not readable. Try again in a moment."
case "$URL" in https://*) ;; *) die "refusing a download that is not https." ;; esac

say "${D}Downloading Daebot $VERSION...${R}"
mkdir -p "$BIN_DIR"
NEW="$BIN_DIR/.daebot-download.$$"
trap 'rm -rf "$TMPD" "$NEW"' EXIT
fetch "$URL" "$NEW" || die "the download failed. Try again in a moment."
GOT="$(sha256 "$NEW")"
[ "$GOT" = "$SUM" ] || die "the download did not match its checksum (expected $SUM, got $GOT). Nothing was installed."
chmod 755 "$NEW"
# Prove it runs on this computer before it replaces anything.
RAN="$("$NEW" --version 2>/dev/null || true)"
[ "$RAN" = "$VERSION" ] || die "the downloaded build did not start on this computer (it said: ${RAN:-nothing}). Nothing was installed."

# A `daebot` that Daebot did not put there is moved aside, never deleted (same rule as the desktop app's Install terminal command).
if [ -e "$TARGET" ] || [ -L "$TARGET" ]; then
  OURS=0
  if grep -q "$SHIM_MARK" "$TARGET" 2>/dev/null; then OURS=1; fi
  if [ -f "$DAEBOT_DIR/cli-install.json" ] && grep -q "\"path\": *\"$TARGET\"" "$DAEBOT_DIR/cli-install.json" 2>/dev/null; then OURS=1; fi
  if [ "$OURS" = 0 ] && [ ! -e "$TARGET.before-daebot" ]; then mv "$TARGET" "$TARGET.before-daebot"; say "${D}Moved your existing $TARGET to $TARGET.before-daebot${R}"; fi
fi
mv -f "$NEW" "$TARGET"

mkdir -p "$DAEBOT_DIR" && chmod 700 "$DAEBOT_DIR" 2>/dev/null || true
esc() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
printf '{\n  "v": 1,\n  "path": "%s",\n  "version": "%s",\n  "installedAt": %s000,\n  "from": "install.sh"\n}\n' "$(esc "$TARGET")" "$VERSION" "$(date +%s)" > "$DAEBOT_DIR/cli-install.json.tmp"
mv -f "$DAEBOT_DIR/cli-install.json.tmp" "$DAEBOT_DIR/cli-install.json"

# ---- PATH: one line in the shell's startup file, only when ~/.local/bin is not already there.
NEW_TERMINAL=0
case ":$PATH:" in
  *":$BIN_DIR:"*|*":$HOME/.local/bin/:"*) ;;
  *)
    SH="$(basename "${SHELL:-}")"
    case "$SH" in
      zsh) RCS="$HOME/.zshrc" ;;
      bash) if [ "$OS" = darwin ]; then RCS="$HOME/.bash_profile $HOME/.bashrc"; else RCS="$HOME/.bashrc $HOME/.profile"; fi ;;
      fish) RCS="$HOME/.config/fish/conf.d/daebot.fish" ;;
      *) RCS="$HOME/.profile" ;;
    esac
    for RC in $RCS; do
      if [ -f "$RC" ] && { grep -qF "$RC_MARK" "$RC" || grep -qE '(\$HOME|~|'"$HOME"')/\.local/bin' "$RC"; }; then continue; fi
      mkdir -p "$(dirname "$RC")"
      case "$RC" in
        *.fish) printf '%s\nfish_add_path -g "$HOME/.local/bin"\n' "$RC_MARK" >> "$RC" ;;
        *) printf '\n%s\nexport PATH="$HOME/.local/bin:$PATH"\n' "$RC_MARK" >> "$RC" ;;
      esac
      say "${D}Added ~/.local/bin to your PATH in $RC${R}"
    done
    NEW_TERMINAL=1
    ;;
esac

say ""
say "${O}●${R} ${B}Daebot $VERSION installed${R} at $TARGET"
if [ "$NEW_TERMINAL" = 1 ]; then
  say "Open a new terminal window (or run: export PATH=\"\$HOME/.local/bin:\$PATH\")."
fi
say ""
say "${B}Type daebot to start.${R}"
say ""
