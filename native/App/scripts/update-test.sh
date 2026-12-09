#!/bin/bash
# One whole update of the Debug app, unattended and unseen: `just update-test` (which builds the
# Debug app first). Not part of `just verify`.
#
# INTERFACE (another lane, the release rehearsal, runs it as it is): no arguments. It uses the
# Debug app `just build-debug` made, makes two copies of it (the second with higher version
# values), signs them ad hoc, signs the second's archive and a feed with a throwaway Ed25519 key,
# serves them on 127.0.0.1, runs the first copy off screen until its update is ready, quits it
# with SIGTERM and checks that the second is in its place. It prints one `update-test: ok <step>`
# or `update-test: FAIL <step>` line per step, then `LEFT BEHIND (empty lines mean nothing):`
# with anything that stayed, then `END`. Exit 0 only when every step passed, else 1.
#
# Never a Release app, a window, the focus, `open`, Finder, a mounted volume or a keychain. The
# copies live in native/.build/update-test/<run>/ (not a temporary folder: there the app would
# not check, by `AppPlace`'s rule); the key, the feed, the support folder and the logs live in a
# temporary folder. Both copies carry a throwaway bundle id, whose defaults domain, `~/Library`
# folders and launchd jobs the trap removes, and nothing else's. The restart itself
# (`shell.restartToUpdate`) starts the app as a person starts it, so it is a hand check.
set -u
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
BUILT="$ROOT/native/.build/xcode/Build/Products/Debug/Squurl.app"
TOOLS="$ROOT/native/.build/artifacts/sparkle/Sparkle/bin"
ID=com.squurl.app.debug.updatetest
# The trap removes $T and $RUN whole, so both must be this run's own new folders: a failed
# `mktemp` would leave `cd ""` in the working directory, and the cleanup would remove that.
TMADE="$(mktemp -d "${TMPDIR:-/tmp}/squt.XXXXXX")" || TMADE=""
T="$([ -n "$TMADE" ] && cd "$TMADE" && pwd -P)"
case "$(basename "${T:-/}")" in
squt.??????) ;;
*)
  echo "update-test: FAIL a temporary folder of its own"
  exit 1
  ;;
esac
RUN="$ROOT/native/.build/update-test/$(basename "$T")"
A="$RUN/A/Squurl.app" B="$RUN/B/Squurl.app"
SERVER_PID="" APP_PID="" PORT=""
LEFTOVERS=("Library/Preferences/$ID.plist" "Library/Caches/$ID" "Library/HTTPStorages/$ID"
  "Library/HTTPStorages/$ID.binarycookies" "Library/Saved Application State/$ID.savedState"
  "Library/WebKit/$ID" "Library/Application Support/$ID")
JOBS=("$ID-sparkle-updater" "$ID-sparkle-progress")
REAL_LIST="$(security list-keychains -d user)"
FAILS=0

ok() { echo "update-test: ok $1"; }
fail() {
  echo "update-test: FAIL $1"
  FAILS=$((FAILS + 1))
}
stop() { [ -n "$1" ] && kill -TERM "$1" 2>/dev/null && wait "$1" 2>/dev/null; }

cleanup() {
  stop "$APP_PID"
  stop "$SERVER_PID"
  for job in "${JOBS[@]}"; do launchctl remove "$job" 2>/dev/null; done
  defaults delete "$ID" >/dev/null 2>&1
  for p in "${LEFTOVERS[@]}"; do rm -rf "${HOME:?}/$p"; done
  rm -rf "$T" "$RUN"
  rmdir "$ROOT/native/.build/update-test" 2>/dev/null
  echo "LEFT BEHIND (empty lines mean nothing):"
  [ -e "$T" ] && echo "  $T"
  [ -e "$RUN" ] && echo "  $RUN"
  [ -n "$PORT" ] && lsof -nP -iTCP:"$PORT" -sTCP:LISTEN 2>/dev/null | sed 's/^/  /'
  pgrep -fl "$RUN/" | sed 's/^/  /'
  defaults read "$ID" >/dev/null 2>&1 && echo "  defaults domain $ID"
  for p in "${LEFTOVERS[@]}"; do [ -e "$HOME/$p" ] && echo "  ~/$p"; done
  launchctl list 2>/dev/null | grep -F "$ID" | sed 's/^/  launchd /'
  mount | grep -F "$T" | sed 's/^/  /'
  [ "$(security list-keychains -d user)" = "$REAL_LIST" ] || echo "  THE KEYCHAIN SEARCH LIST CHANGED"
  echo "END"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

finish() {
  [ "$FAILS" -eq 0 ] || exit 1
  exit 0
}
version() { plutil -extract CFBundleShortVersionString raw "$1/Contents/Info.plist" 2>/dev/null; }
# Waits up to $2 seconds for the app's output to hold a line matching $1 (after line $3).
await() {
  local i
  for i in $(seq 1 "$2"); do
    tail -n "+${3:-1}" "$T/app.log" 2>/dev/null | grep -q "$1" && return 0
    kill -0 "$APP_PID" 2>/dev/null || return 1
    sleep 1
  done
  return 1
}
# Starts copy A as `just smoke` starts the Debug app: off screen, on a temporary support folder.
run_a() {
  SQUURL_SUPPORT="$T/s" SQUURL_UPDATE_FEED="http://127.0.0.1:$PORT/appcast.xml" \
    "$A/Contents/MacOS/Squurl" --off-screen >>"$T/app.log" 2>&1 &
  APP_PID=$!
}
# SIGTERM, as smoke-debug.sh's `quit`; the app must end by itself within 60 seconds.
quit_a() {
  local i
  kill -TERM "$APP_PID" 2>/dev/null
  for i in $(seq 1 600); do
    kill -0 "$APP_PID" 2>/dev/null || {
      wait "$APP_PID" 2>/dev/null
      APP_PID=""
      return 0
    }
    sleep 0.1
  done
  kill -9 "$APP_PID" 2>/dev/null
  wait "$APP_PID" 2>/dev/null
  APP_PID=""
  return 1
}
# Signs a copy ad hoc, inside out: Sparkle's services and tools, the framework, the helpers, the app.
sign_copy() {
  local f="$1/Contents/Frameworks/Sparkle.framework/Versions/B" p
  for p in "$f/XPCServices/Installer.xpc" "$f/XPCServices/Downloader.xpc" "$f/Autoupdate" \
    "$f/Updater.app" "$1/Contents/Frameworks/Sparkle.framework" "$1/Contents/Helpers/squurl" \
    "$1/Contents/Helpers/SquurlNativeHost" "$1"; do
    codesign --force --sign - "$p" 2>>"$T/sign.log" || return 1
  done
  codesign --verify --strict --deep "$1" 2>>"$T/sign.log"
}
# make_copy <app> <version> <build>: the built app with the throwaway id, the test key and versions.
make_copy() {
  mkdir -p "$(dirname "$1")" && ditto "$BUILT" "$1" || return 1
  plutil -replace CFBundleIdentifier -string "$ID" "$1/Contents/Info.plist" &&
    plutil -replace SUPublicEDKey -string "$PUBKEY" "$1/Contents/Info.plist" &&
    plutil -replace CFBundleShortVersionString -string "$2" "$1/Contents/Info.plist" &&
    plutil -replace CFBundleVersion -string "$3" "$1/Contents/Info.plist" &&
    sign_copy "$1"
}
# feed <item xml>: the appcast, signed in place with the throwaway key and verified.
feed() {
  cat >"$T/feed/appcast.xml" <<EOF
<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
<channel><title>Squurl</title>$1</channel></rss>
EOF
  "$TOOLS/sign_update" --ed-key-file "$T/ed25519.key" --disable-signing-warning "$T/feed/appcast.xml" &&
    "$TOOLS/sign_update" --verify --ed-key-file "$T/ed25519.key" "$T/feed/appcast.xml" >/dev/null 2>&1
}

[ -d "$BUILT" ] || {
  fail "the Debug app is built (run just build-debug)"
  finish
}
for tool in sign_update; do
  [ -x "$TOOLS/$tool" ] || {
    fail "Sparkle's $tool is in native/.build/artifacts (run just build-debug)"
    finish
  }
done

# The Debug app carries the framework, is validly signed, and contains the debug-only names
# (the release build checks its app does not).
if [ -d "$BUILT/Contents/Frameworks/Sparkle.framework" ] &&
  codesign --verify --strict --deep "$BUILT" 2>/dev/null; then
  ok "the Debug app carries Sparkle.framework and its signature is valid"
else fail "the Debug app carries Sparkle.framework and its signature is valid"; fi
if grep -rqa SQUURL_UPDATE_FEED "$BUILT/Contents/MacOS" &&
  python3 -I -c 'import pathlib, sys; sys.exit(0 if any(b"\0update: \0" in p.read_bytes() for p in pathlib.Path(sys.argv[1]).iterdir() if p.is_file()) else 1)' "$BUILT/Contents/MacOS"; then
  ok "the Debug app contains SQUURL_UPDATE_FEED and its state lines"
else fail "the Debug app contains SQUURL_UPDATE_FEED and its state lines"; fi

# A throwaway Ed25519 key, in the temporary folder only: the private seed for sign_update, the
# public half for the copies' Info.plist.
cat >"$T/keygen.swift" <<'EOF'
import CryptoKit
import Foundation
let key = Curve25519.Signing.PrivateKey()
let path = CommandLine.arguments[1]
guard FileManager.default.createFile(
    atPath: path, contents: Data(key.rawRepresentation.base64EncodedString().utf8),
    attributes: [.posixPermissions: 0o600])
else { exit(73) }
print(key.publicKey.rawRepresentation.base64EncodedString())
EOF
PUBKEY="$(swift "$T/keygen.swift" "$T/ed25519.key" 2>>"$T/keygen.log")"
if [ -n "$PUBKEY" ] && [ -s "$T/ed25519.key" ]; then ok "a throwaway update key"; else
  fail "a throwaway update key"
  finish
fi

if make_copy "$A" 0.9 900 && make_copy "$B" 0.9.1 901; then
  ok "two signed copies, 0.9 (900) and 0.9.1 (901), under native/.build/update-test"
else
  tail -n 5 "$T/sign.log"
  fail "two signed copies, 0.9 (900) and 0.9.1 (901), under native/.build/update-test"
  finish
fi

# A server on 127.0.0.1 that keeps each request's line and headers.
mkdir -p "$T/feed" "$T/s"
cat >"$T/serve.py" <<'EOF'
import functools, http.server, sys
port, folder, log = int(sys.argv[1]), sys.argv[2], sys.argv[3]
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
    def do_GET(self):
        with open(log, "a") as f:
            f.write(self.requestline + "\n")
            for k, v in self.headers.items(): f.write("  %s: %s\n" % (k, v))
        super().do_GET()
http.server.ThreadingHTTPServer(("127.0.0.1", port), functools.partial(Handler, directory=folder)).serve_forever()
EOF
PORT="$(python3 -I -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')"
python3 -I "$T/serve.py" "$PORT" "$T/feed" "$T/requests.log" >"$T/server.log" 2>&1 &
SERVER_PID=$!
ditto -c -k --sequesterRsrc --keepParent "$B" "$T/feed/Squurl.zip"
SIG="$("$TOOLS/sign_update" --ed-key-file "$T/ed25519.key" "$T/feed/Squurl.zip")"
ITEM="<item><title>0.9.1</title><link>http://127.0.0.1:$PORT/changes</link>
<sparkle:version>901</sparkle:version><sparkle:shortVersionString>0.9.1</sparkle:shortVersionString>
<pubDate>$(LC_ALL=C date -u '+%a, %d %b %Y %H:%M:%S +0000')</pubDate>
<enclosure url=\"http://127.0.0.1:$PORT/Squurl.zip\" type=\"application/octet-stream\" $SIG/></item>"
if [ -n "$SIG" ] && feed ""; then ok "the archive and the feed are signed and verify"; else
  fail "the archive and the feed are signed and verify"
  finish
fi
for _ in $(seq 1 30); do curl -fsS -o /dev/null "http://127.0.0.1:$PORT/appcast.xml" && break; sleep 0.3; done
: >"$T/requests.log"

# 1. A check that finds nothing: one request, the feed, with no query, then idle.
run_a
if await '^update: idle' 120 && await '^update: checking' 1; then
  ok "a check that finds nothing ends idle"
else fail "a check that finds nothing ends idle"; fi
quit_a || fail "copy A quits on SIGTERM"
echo "  the request (header values as sent):"
sed 's/^/    /' "$T/requests.log"
if [ "$(grep -c '^GET ' "$T/requests.log")" = 1 ] && grep -q '^GET /appcast.xml HTTP/1.1$' "$T/requests.log"; then
  ok "one request per check that finds nothing: the feed, with no query"
else fail "one request per check that finds nothing: the feed, with no query"; fi

# 2. The update: found, fetched and ready; installed when the app quits; never started again.
feed "$ITEM" || fail "the feed with the update is signed"
defaults delete "$ID" SULastCheckTime >/dev/null 2>&1
: >"$T/requests.log"
FROM="$(($(wc -l <"$T/app.log") + 1))"
run_a
if await '^update: ready 0.9.1' 180 "$FROM"; then ok "the state passes through ready"; else
  fail "the state passes through ready"
  tail -n 20 "$T/app.log" | cut -c1-200 | sed 's/^/    /'
fi
if quit_a; then ok "copy A quits on SIGTERM"; else fail "copy A quits on SIGTERM"; fi
for _ in $(seq 1 90); do [ "$(version "$A")" = 0.9.1 ] && break; sleep 1; done
if [ "$(version "$A")" = 0.9.1 ] && codesign --verify --strict --deep "$A" 2>/dev/null; then
  ok "the bundle in place is 0.9.1 and its signature is valid"
else fail "the bundle in place is 0.9.1 and its signature is valid (it is $(version "$A"))"; fi
sleep 5
if pgrep -f "$A/Contents/MacOS/Squurl" >/dev/null; then fail "Squurl was not started again"; else
  ok "Squurl was not started again"
fi
grep -c '^GET ' "$T/requests.log" | sed 's/^/  requests during the update: /'
grep '^GET ' "$T/requests.log" | sed 's/^/    /'
finish
