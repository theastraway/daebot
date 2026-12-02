#!/usr/bin/env bash
# Archive-first prune of old Daebot releases on the download droplet (download.m-i-n-d.ai).
#
#   agent/desktop/scripts/prune-downloads.sh [--keep N] [--archive DIR] [--dry-run] [--if-above PCT]
#
# Keeps the newest N versions (default 5) and every file a live feed (latest*.yml) names.
# Every other versioned Daebot file is copied to the archive on this computer, its sha256 is compared
# with the server's, and only then is it removed from the server. A mismatch stops the run with nothing deleted.
# --if-above PCT: do nothing unless the droplet's disk is more than PCT% used (publish-release.sh passes 85).
# The Nov 22 2026 and Dec 2 2026 manual prunes followed the same steps (MIND: "download droplet was full").
set -euo pipefail

HOST="${DAEBOT_RELEASE_HOST:?set DAEBOT_RELEASE_HOST=user@host (see RELEASE.md)}"
SSH_KEY="${DAEBOT_SSH_KEY:-$HOME/.ssh/droplet_170_key}"
SSH_OPTS=(-i "$SSH_KEY" -o BatchMode=yes -o ConnectTimeout=10)
REMOTE_DIR="/var/www/evie/download/daebot"
KEEP=5; ARCHIVE="$HOME/Archive/daebot-releases"; DRY_RUN=0; IF_ABOVE=""

while [ $# -gt 0 ]; do
    case "$1" in
        --keep) KEEP="$2"; shift 2 ;;
        --archive) ARCHIVE="$2"; shift 2 ;;
        --dry-run) DRY_RUN=1; shift ;;
        --if-above) IF_ABOVE="$2"; shift 2 ;;
        -h|--help) sed -n 2,11p "$0"; exit 0 ;;
        *) echo "unknown option: $1" >&2; exit 2 ;;
    esac
done
[[ "$KEEP" =~ ^[0-9]+$ ]] && [ "$KEEP" -ge 2 ] || { echo "error: --keep must be 2 or more" >&2; exit 2; }

rssh() { ssh "${SSH_OPTS[@]}" "$HOST" "$@"; }

USED="$(rssh "df --output=pcent / | tail -1 | tr -dc 0-9")"
echo "==> Download droplet disk: ${USED}% used"
if [ -n "$IF_ABOVE" ] && [ "$USED" -le "$IF_ABOVE" ]; then echo "    at or under ${IF_ABOVE}%: nothing to prune"; exit 0; fi

# Versions on the server (x.y.z from Daebot-*.ext names), newest first.
# Desktop installers only: the Android apk (Daebot-1.0.0.apk, android-latest.json) has its own version line and is never pruned.
VERSIONS="$(rssh "ls $REMOTE_DIR" | grep -vE '\.apk$' | grep -oE '^Daebot(-Setup)?-[0-9]+\.[0-9]+\.[0-9]+' | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | sort -uV -r)"
KEEP_VERSIONS="$(printf '%s\n' "$VERSIONS" | head -n "$KEEP")"
# Files the live feeds name are never touched, whatever their version.
FEED_FILES="$(rssh "cat $REMOTE_DIR/latest*.yml 2>/dev/null" | grep -oE '(url|path): *[^ ]+' | awk '{print $2}' | sort -u)"

CANDIDATES=()
while IFS= read -r f; do
    [ -n "$f" ] || continue
    v="$(printf '%s' "$f" | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -1)"
    [ -n "$v" ] || continue
    printf '%s\n' "$KEEP_VERSIONS" | grep -qxF "$v" && continue
    printf '%s\n' "$FEED_FILES" | grep -qxF "$f" && continue
    CANDIDATES+=("$f")
done < <(rssh "ls -p $REMOTE_DIR" | grep -v '/$' | grep -vE '\.apk$' | grep -E '^Daebot(-Setup)?-[0-9]+\.[0-9]+\.[0-9]+')

echo "    keeping versions: $(printf '%s ' $KEEP_VERSIONS)"
echo "    feed files (never touched): $(printf '%s\n' "$FEED_FILES" | wc -l | tr -d ' ')"
if [ "${#CANDIDATES[@]}" -eq 0 ]; then echo "    nothing older than the newest $KEEP versions"; exit 0; fi
echo "    to archive and remove: ${#CANDIDATES[@]} files"
if [ "$DRY_RUN" = 1 ]; then printf '      %s\n' "${CANDIDATES[@]}"; exit 0; fi

mkdir -p "$ARCHIVE"
LIST="$(mktemp)"; trap 'rm -f "$LIST"' EXIT
printf '%s\n' "${CANDIDATES[@]}" > "$LIST"
echo "==> Copying to $ARCHIVE"
rsync -a --files-from="$LIST" -e "ssh ${SSH_OPTS[*]}" "$HOST:$REMOTE_DIR/" "$ARCHIVE/"

echo "==> Verifying sha256 of every copy against the server"
REMOTE_SUMS="$(rssh "cd $REMOTE_DIR && xargs sha256sum" < "$LIST")"
BAD=0
while read -r sum f; do
    local_sum="$(shasum -a 256 "$ARCHIVE/$f" 2>/dev/null | awk '{print $1}')"
    if [ "$local_sum" != "$sum" ]; then echo "    MISMATCH: $f" >&2; BAD=1; fi
done <<< "$REMOTE_SUMS"
[ "$BAD" = 0 ] || { echo "error: a copy does not match the server; nothing was removed." >&2; exit 1; }
echo "    all ${#CANDIDATES[@]} copies match"

echo "==> Removing the archived files from the server"
rssh "cd $REMOTE_DIR && xargs rm -f --" < "$LIST"
echo "==> Download droplet disk now: $(rssh "df --output=pcent / | tail -1 | tr -d ' '") used"
