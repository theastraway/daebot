#!/usr/bin/env bash
# Runs on the download droplet from cron (/etc/cron.d/download-disk-guard, hourly).
# Above THRESHOLD% used it logs a MIND entry and opens one MIND to-do (at most once a day), so a release
# never fails on a full disk again. The fix is the archive-first prune, run from the release Mac:
#   agent/desktop/scripts/prune-downloads.sh        (publish-release.sh also runs it above 85%)
# Config: /etc/download-guard.env (600) with MIND_API_KEY=... and optional THRESHOLD, MIND_BASE.
set -euo pipefail
[ -f /etc/download-guard.env ] && . /etc/download-guard.env
THRESHOLD="${THRESHOLD:-85}"
MIND_BASE="${MIND_BASE:-https://m-i-n-d.ai}"
STAMP=/var/lib/download-guard/last-alert

USED="$(df --output=pcent / | tail -1 | tr -dc 0-9)"
FREE="$(df -h --output=avail / | tail -1 | tr -d ' ')"
logger -t download-disk-guard "disk ${USED}% used, ${FREE} free (alert above ${THRESHOLD}%)"
[ "$USED" -gt "$THRESHOLD" ] || exit 0

mkdir -p "$(dirname "$STAMP")"
TODAY="$(date -u +%F)"
[ "$(cat "$STAMP" 2>/dev/null)" = "$TODAY" ] && exit 0
[ -n "${MIND_API_KEY:-}" ] || { logger -t download-disk-guard "no MIND_API_KEY: cannot alert"; exit 1; }

BIG="$(du -sh /var/www/evie/download/* 2>/dev/null | sort -h | tail -4 | tr '\n' ';')"
TITLE="Download server disk at ${USED}% (${FREE} free), prune before the next release"
BODY="download.m-i-n-d.ai (droplet 45.55.204.209) is ${USED}% full with ${FREE} free; the alert line is ${THRESHOLD}%. Largest: ${BIG} Fix from the release Mac: agent/desktop/scripts/prune-downloads.sh (archives to ~/Archive/daebot-releases, checks sha256, keeps the newest 5 and every feed file). publish-release.sh runs the same prune on its own above ${THRESHOLD}%."

post() { curl -fsS -m 20 -X POST "$MIND_BASE$1" -H "X-API-Key: $MIND_API_KEY" -H "Content-Type: application/json" -d "$2" >/dev/null; }
ENTRY="$(python3 -c 'import json,sys; print(json.dumps({"title":sys.argv[1],"content":sys.argv[2],"entry_type":"text","tags":["download-server","disk","alert"]}))' "$TITLE" "$BODY")"
TODO="$(python3 -c 'import json,sys; print(json.dumps({"title":sys.argv[1],"description":sys.argv[2],"priority":"high","spec":{"owner":"Anthony / release Mac: run prune-downloads.sh (do not dispatch)"}}))' "$TITLE" "$BODY")"
post /developer/v1/entries "$ENTRY" && post /developer/v1/todos "$TODO" && echo "$TODAY" > "$STAMP"
logger -t download-disk-guard "alerted MIND: ${TITLE}"
