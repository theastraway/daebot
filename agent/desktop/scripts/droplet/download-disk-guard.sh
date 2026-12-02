#!/usr/bin/env bash
# Runs on the download droplet from cron (/etc/cron.d/download-disk-guard, hourly).
# Above THRESHOLD% used it logs a MIND entry and opens one MIND to-do (at most once a day), so a release
# never fails on a full disk again. The fix is the archive-first prune, run from the release Mac:
#   agent/desktop/scripts/prune-downloads.sh        (publish-release.sh also runs it above 85%)
# Config: /etc/download-guard.env (600) with MIND_API_KEY=... (scopes entries:write + life:write; its own key
# "Download disk guard - droplet 45.55.204.209") and optional THRESHOLD, MIND_BASE, MIND_PROJECT_ID.
set -euo pipefail
[ -f /etc/download-guard.env ] && . /etc/download-guard.env
THRESHOLD="${THRESHOLD:-85}"
MIND_BASE="${MIND_BASE:-https://m-i-n-d.ai}"
MIND_PROJECT_ID="${MIND_PROJECT_ID:-521c9bf1-fdd6-44fd-987e-6926cf5ad2b0}"   # the Daebot project in LIFE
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

post() { curl -fsS -m 20 -A download-disk-guard/1.1 -X POST "$MIND_BASE$1" -H "X-API-Key: $MIND_API_KEY" -H "Content-Type: application/json" -d "$2" >/dev/null; }
# content_b64: the body names script paths, which Render's WAF can 403 in a plain field.
ENTRY="$(python3 -c 'import json,sys,base64; print(json.dumps({"title":sys.argv[1],"content_b64":base64.b64encode(sys.argv[2].encode()).decode(),"tags":["download-server","disk","alert"]}))' "$TITLE" "$BODY")"
# spec.owner + an agent assignee keep the to-do from being auto-dispatched to the Daebot Engineer.
TODO="$(python3 -c 'import json,sys; print(json.dumps({"project_id":sys.argv[3],"title":sys.argv[1],"description":"Download droplet disk is above the alert line. Run the archive-first prune from the release Mac (see the MIND entry with the same title).","notes":sys.argv[2].replace("/"," / "),"priority":"high","tags":["download-server","disk"],"assignee_type":"agent","assignee_label":"Release Mac (AJC M5 MAX)","spec":{"owner":"Release Mac operator: run prune-downloads.sh. Do not dispatch."}}))' "$TITLE" "$BODY" "$MIND_PROJECT_ID")"
if post /developer/v1/entries "$ENTRY" && post /developer/v1/todos "$TODO"; then
    echo "$TODAY" > "$STAMP"
    logger -t download-disk-guard "alerted MIND: ${TITLE}"
else
    logger -t download-disk-guard "FAILED to alert MIND (entry or to-do POST failed); will retry next hour"
    exit 1
fi
