#!/usr/bin/env bash
# Smoke check for the built app: launches Squurl.app with --smoke, which opens a temporary library
# (never the default one), loads the bundled interface through squurl-app://, round-trips bridge
# calls both ways, adds an image and an HTML file renamed .png by path through core.request, finds
# the image with items.query, waits for ingest, loads its thumbnail and a byte range of its
# original through squurl-media://, checks the impostor is refused or inert, checks the 120 Hz
# override applied. Then, on a temporary support folder (never the real socket, credentials, Inbox
# or browser folders), the app's own service: a socket client pairs and is approved through the
# service, adds a file over the socket, and an Inbox entry is imported; the development extension's
# token, origin list and Chrome manifest are checked. Prints a report and exits non-zero on any
# failure. Leaves nothing running and removes the temporary folders.
# Usage: native/App/scripts/smoke.sh [path/to/Squurl.app]
set -euo pipefail

app="${1:-native/.build/xcode/Build/Products/Release/Squurl.app}"
bin="$app/Contents/MacOS/Squurl"
if [ ! -x "$bin" ]; then
  echo "error: $bin is missing; run 'just build' first" >&2
  exit 1
fi

"$bin" --smoke &
pid=$!
# The app's own watchdog (ShellSmoke.watchdogSeconds, 1000 s) is longer than every inner wait at
# its limit (worstCaseSeconds, 880 s) and names the step it stopped in. This one covers a launch
# that never starts that watchdog, so it is longer still; SmokeLimitsTests holds them apart.
limit=1100
(sleep "$limit" && kill -9 "$pid" && echo "smoke: FAIL killed after $limit s: the app never started its own watchdog") 2>/dev/null &
watchdog=$!

status=0
wait "$pid" || status=$?
pkill -P "$watchdog" 2>/dev/null || true
kill "$watchdog" 2>/dev/null || true
wait "$watchdog" 2>/dev/null || true
exit "$status"
