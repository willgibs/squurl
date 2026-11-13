#!/usr/bin/env bash
# Smoke check for the built app: launches Squurl.app with --smoke, which loads the bundled
# interface through squurl-app://, round-trips bridge calls both ways, reads a byte range through
# squurl-media://, checks the 120 Hz override applied, prints a report and exits non-zero on any
# failure. Takes a few seconds and leaves nothing running.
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
# The app has its own 20 s watchdog; this one covers a launch that never gets that far.
(sleep 30 && kill -9 "$pid" && echo "smoke: FAIL killed after 30 s") 2>/dev/null &
watchdog=$!

status=0
wait "$pid" || status=$?
pkill -P "$watchdog" 2>/dev/null || true
kill "$watchdog" 2>/dev/null || true
wait "$watchdog" 2>/dev/null || true
exit "$status"
