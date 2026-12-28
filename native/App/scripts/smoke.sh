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

# The real folders the app serves from: the run must leave each exactly as it found it.
support="$HOME/Library/Application Support"
real=("$support/Squurl" "$support/Squurl Debug" "$(getconf DARWIN_USER_TEMP_DIR)com.squurl.app")
for browser in "Google/Chrome" "Google/Chrome Beta" "Google/Chrome Canary" "Chromium" \
  "Microsoft Edge" "BraveSoftware/Brave-Browser" "Arc/User Data"; do
  real+=("$support/$browser/NativeMessagingHosts")
done
# A browser's NativeMessagingHosts folder is shared with other apps: there the snapshot holds the
# name of every entry (a file Squurl adds or removes is caught whatever its name) and the facts of
# Squurl's own `com.squurl.*` entries only, so another app rewriting its manifest is no failure.
snapshot() {
  local folder
  for folder in "${real[@]}"; do
    if [ ! -e "$folder" ]; then
      echo "absent: $folder"
    elif [ "${folder##*/}" = NativeMessagingHosts ]; then
      find "$folder" -mindepth 1 2>&1 | LC_ALL=C sort
      find "$folder" -mindepth 1 -name 'com.squurl.*' -exec stat -f '%N %p %z %m %c' {} + 2>&1 | LC_ALL=C sort
    else
      find "$folder" -exec stat -f '%N %p %z %m %c' {} + 2>&1 | LC_ALL=C sort
    fi
  done
}
before="$(snapshot)"

# Every process started below is stopped however the run ends, and one still running at the end
# fails it (smoke-processes.sh).
source "$(dirname "$0")/smoke-processes.sh"

SQUURL_SMOKE_MCP="$(cd "$(dirname "$0")" && pwd)/smoke-mcp.sh" \
  SQUURL_SMOKE_HELPER="$(cd "$debug_app" && pwd)/Contents/Helpers/squurl" "$bin" --smoke &
pid=$!
# The app's own watchdog (ShellSmoke.watchdogSeconds, 1520 s) is longer than every inner wait at
# its limit (worstCaseSeconds, 1400 s) and names the step it stopped in. This one covers a launch
# that never starts that watchdog, so it is longer still; SmokeLimitsTests holds them apart.
limit=1620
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

if [ "$(snapshot)" = "$before" ]; then
  echo "smoke: real support and browser manifest folders unchanged (${#real[@]} checked)"
else
  echo "smoke: FAIL a real support or browser manifest folder changed during the run"
  diff <(echo "$before") <(snapshot) | head -20 || true
  status=1
fi
none_left_running || status=1
exit "$status"
