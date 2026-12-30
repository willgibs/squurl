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
# failure. Leaves nothing running (a copy it started still running at the end fails the run) and
# removes the temporary folders.
# Then the Debug app, launched as a person launches it but on a temporary support folder
# (SQUURL_SUPPORT): its name, one copy per folder, a signal during launch, and the window's frame
# across quits (smoke-debug.sh).
# Usage: native/App/scripts/smoke.sh [path/to/Squurl.app] [path/to/Debug/Squurl.app]
set -euo pipefail

app="${1:-native/.build/xcode/Build/Products/Release/Squurl.app}"
bin="$app/Contents/MacOS/Squurl"
debug_app="${2:-native/.build/xcode/Build/Products/Debug/Squurl.app}"
for need in "$bin" "$debug_app/Contents/MacOS/Squurl"; do
  if [ ! -x "$need" ]; then
    echo "error: $need is missing; run 'just build' and 'just build-debug' first" >&2
    exit 1
  fi
done

# The run must leave the real folders as it found them.
source "$(dirname "$0")/real-folders.sh"

# Every process started below is stopped however the run ends, and one still running at the end
# fails it (smoke-processes.sh).
source "$(dirname "$0")/smoke-processes.sh"

SQUURL_SMOKE_MCP="$(cd "$(dirname "$0")" && pwd)/smoke-mcp.sh" \
  SQUURL_SMOKE_HELPER="$(cd "$debug_app" && pwd)/Contents/Helpers/squurl" "$bin" --smoke &
pid=$!
# The app's own watchdog (ShellSmoke.watchdogSeconds, 1650 s) is longer than every inner wait at
# its limit (worstCaseSeconds, 1530 s) and names the step it stopped in. This one covers a launch
# that never starts that watchdog, so it is longer still; SmokeLimitsTests holds them apart.
limit=1750
(sleep "$limit" && kill -9 "$pid" && echo "smoke: FAIL killed after $limit s: the app never started its own watchdog") 2>/dev/null &
watchdog=$!

status=0
wait "$pid" || status=$?
pkill -P "$watchdog" 2>/dev/null || true
kill "$watchdog" 2>/dev/null || true
wait "$watchdog" 2>/dev/null || true

# The run ends with a SIGTERM to itself (the app checks its socket is gone); its temporary
# service folder must be gone too.
tmp="${TMPDIR:-$(getconf DARWIN_USER_TEMP_DIR)}"
service_folder="${tmp%/}/sq$pid"
if [ -e "$service_folder" ]; then
  echo "smoke: FAIL the temporary service folder was left behind"
  status=1
fi

# The app has no way to open a PDF: its code names none of macOS's. The helper's does, or this
# would see nothing.
opens_pdfs() { nm -u "$@" 2>/dev/null | grep -cE '_CGPDF(Document|Page|Scanner)|_OBJC_CLASS_\$_PDF' || true; }
shopt -s nullglob
for of in "$app" "$debug_app"; do
  if [ "$(opens_pdfs "$of/Contents/Helpers/squurl")" -gt 0 ] &&
    [ "$(opens_pdfs "$of"/Contents/MacOS/*)" -eq 0 ]; then
    echo "smoke: ok   only the helper can open a PDF ($(basename "$(dirname "$of")"))"
  else
    echo "smoke: FAIL the app itself can open a PDF, or its helper cannot ($of)"
    status=1
  fi
done
shopt -u nullglob

source "$(dirname "$0")/smoke-debug.sh"
debug_checks "$debug_app" "$app" || status=1

real_folders_same smoke || status=1
none_left_running || status=1
exit "$status"
