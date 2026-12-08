#!/bin/bash
# Spike UP0: one whole Sparkle 2 update, 0.0.1 to 0.0.2, signed with one throwaway self-signed
# identity, from an EdDSA-signed feed on 127.0.0.1. Prints PASS, FAIL or NEEDS HANDS per
# measurement (a) to (g). Everything it makes lives in one `mktemp -d` folder that a trap
# removes, with the keychain file, the server, the disk image and the app's own leftovers.
# See README.md and docs/spikes/updates-and-signing.md.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
ID=com.squurl.spike.update
NAME=UpdateSpike
LSREG=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
OSSL=/usr/bin/openssl
T="$(cd "$(mktemp -d "${TMPDIR:-/tmp}/up0.XXXXXX")" && pwd -P)"
H="$T/home" KC="$T/spike.keychain-db" PW="$($OSSL rand -hex 16)"
SERVER_PID="" PORT="" MNT=""
LEFTOVERS=("Library/Preferences/$ID.plist" "Library/Caches/$ID" "Library/HTTPStorages/$ID"
  "Library/HTTPStorages/$ID.binarycookies" "Library/Saved Application State/$ID.savedState"
  "Library/WebKit/$ID" "Library/Application Support/$ID")
REAL_LIST="$(security list-keychains -d user)"

say() { printf '%s\n' "$*"; }
FAILS=0
result() { say "RESULT ($1) $2: $3"; [ "$2" = FAIL ] && FAILS=$((FAILS + 1)); return 0; }
leftovers() { for p in "${LEFTOVERS[@]}"; do [ -e "$HOME/$p" ] && say "  ~/$p"; done; }

cleanup() {
  [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null
  pkill -f "$T/" 2>/dev/null
  [ -n "$MNT" ] && hdiutil detach -quiet -force "$MNT" 2>/dev/null
  [ -e "$KC" ] && HOME="$H" security delete-keychain "$KC" 2>/dev/null
  for app in "$T"/*/"$NAME.app"; do [ -d "$app" ] && "$LSREG" -u "$app" 2>/dev/null; done
  defaults delete "$ID" >/dev/null 2>&1
  for p in "${LEFTOVERS[@]}"; do rm -rf "${HOME:?}/$p"; done
  rm -rf "$T"
  say "LEFT BEHIND (empty lines mean nothing):"
  [ -e "$T" ] && say "  $T"
  [ -n "$PORT" ] && lsof -nP -iTCP:"$PORT" -sTCP:LISTEN 2>/dev/null | sed 's/^/  /'
  pgrep -fl "$NAME.app" | sed 's/^/  /'
  defaults read "$ID" >/dev/null 2>&1 && say "  defaults domain $ID"
  leftovers
  [ "$(security list-keychains -d user)" = "$REAL_LIST" ] || say "  THE KEYCHAIN SEARCH LIST CHANGED"
  say "END"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# Waits up to $2 seconds for the report to hold a line matching $1.
await() { for _ in $(seq 1 "$2"); do grep -q "$1" "$T/report.log" 2>/dev/null && return 0; sleep 1; done; return 1; }

say "== build (swift build -c release; Sparkle comes from SwiftPM's cache after the first run)"
swift build -c release --package-path "$HERE" --disable-keychain --only-use-versions-from-resolved-file >"$T/build.log" 2>&1 || {
  tail -20 "$T/build.log"; result build FAIL "swift build"; exit 1; }
grep -E "Fetch|Download|Clon|Computing|Working copy" "$T/build.log" | cut -c1-160 | sed 's/^/  swiftpm: /'
say "  swiftpm: $(grep -cE "Fetch|Download|Clon" "$T/build.log") fetch or download lines"
BIN="$(swift build -c release --package-path "$HERE" --show-bin-path)"
FW="$(find "$HERE/.build/artifacts" -path '*macos-arm64_x86_64/Sparkle.framework' -maxdepth 5 | head -1)"
TOOLS="$(dirname "$(dirname "$(dirname "$FW")")")/bin"
say "Sparkle: $(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$FW/Resources/Info.plist") tools: ${TOOLS#"$HERE/"}"

say "== identity (a keychain file of its own; HOME points into the temporary folder)"
mkdir -p "$H"
# The user search list is read from $HOME; with HOME here it is empty, so creating a keychain
# cannot reach the person's real list. If that ever stops being true, stop before creating it.
if [ -n "$(HOME="$H" security list-keychains -d user | grep -v "$H")" ]; then
  result a "NEEDS HANDS" "the search list does not follow HOME; creating a keychain would change it"
  exit 2
fi
cat >"$T/cert.cnf" <<'EOF'
[req]
distinguished_name = dn
prompt = no
x509_extensions = ext
[dn]
CN = Squurl Spike UP0
[ext]
basicConstraints = critical, CA:false
keyUsage = critical, digitalSignature
extendedKeyUsage = critical, codeSigning
subjectKeyIdentifier = hash
EOF
$OSSL req -x509 -newkey rsa:2048 -nodes -days 2 -config "$T/cert.cnf" \
  -keyout "$T/id.key" -out "$T/id.crt" 2>/dev/null
$OSSL pkcs12 -export -inkey "$T/id.key" -in "$T/id.crt" -name "Squurl Spike UP0" \
  -passout "pass:$PW" -out "$T/id.p12"
SHA1="$($OSSL x509 -in "$T/id.crt" -noout -fingerprint -sha1 | cut -d= -f2 | tr -d :)"
HOME="$H" security create-keychain -p "$PW" "$KC"
HOME="$H" security set-keychain-settings "$KC"
HOME="$H" security unlock-keychain -p "$PW" "$KC"
HOME="$H" security import "$T/id.p12" -k "$KC" -P "$PW" -T /usr/bin/codesign >/dev/null
HOME="$H" security set-key-partition-list -S apple-tool:,apple: -s -k "$PW" "$KC" >/dev/null
HOME="$H" security find-identity -p codesigning "$KC" | sed 's/^/  /'
[ "$(security list-keychains -d user)" = "$REAL_LIST" ] && say "  the real search list is unchanged"

# Signs with $1: "-" ad hoc; "file" the throwaway identity in the keychain file; anything else
# an identity in the person's own keychain (UP0_IDENTITY, made by hand). Gives up after 30 s,
# which is what a keychain question nobody answers looks like.
sign_one() {
  local who="$1" path="$2"
  case "$who" in
    -) codesign --force --sign - "$path" 2>>"$T/sign.log"; return ;;
    file) HOME="$H" codesign --force --sign "$SHA1" --keychain "$KC" --timestamp=none "$path" 2>>"$T/sign.log" & ;;
    *) codesign --force --sign "$who" --timestamp=none "$path" 2>>"$T/sign.log" & ;;
  esac
  local pid=$! n=0
  while kill -0 "$pid" 2>/dev/null; do
    n=$((n + 1)); [ "$n" -gt 30 ] && { kill "$pid"; return 124; }; sleep 1
  done
  wait "$pid"
}
cp /usr/bin/true "$T/probe"
# UP0_IDENTITY must be a SHA-1: "-" would sign ad hoc and "file" the throwaway, under a false label.
if [ -n "${UP0_IDENTITY:-}" ] && ! [[ "$UP0_IDENTITY" =~ ^[0-9A-Fa-f]{40}$ ]]; then
  result identity FAIL "UP0_IDENTITY is set but is not the 40-hex SHA-1 of an identity"
  exit 2
fi
if [ -n "${UP0_IDENTITY:-}" ]; then SIGNER="$UP0_IDENTITY" LABEL="signed with UP0_IDENTITY"
elif sign_one file "$T/probe"; then SIGNER=file LABEL="signed with the throwaway identity"
else
  say "  codesign --keychain <file> --sign <SHA-1>: $(tail -1 "$T/sign.log")"
  result identity "NEEDS HANDS" "codesign finds no identity in a keychain file it is not trusted in; the rest runs ad hoc"
  SIGNER=- LABEL="signed ad hoc (fallback)"
fi
say "  signer: $LABEL"

sign_app() {
  local who="$1" app="$2" f="$2/Contents/Frameworks/Sparkle.framework/Versions/B"
  for p in "$f/XPCServices/Installer.xpc" "$f/XPCServices/Downloader.xpc" "$f/Autoupdate" \
    "$f/Updater.app" "$2/Contents/Frameworks/Sparkle.framework" "$app"; do
    sign_one "$who" "$p" || return $?
  done
}
# make_app <folder> <version> <build> <feed name>
make_app() {
  local app="$1/$NAME.app"
  mkdir -p "$app/Contents/MacOS" "$app/Contents/Frameworks"
  cp "$BIN/$NAME" "$app/Contents/MacOS/$NAME"
  ditto "$FW" "$app/Contents/Frameworks/Sparkle.framework"
  cat >"$app/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>$ID</string>
<key>CFBundleExecutable</key><string>$NAME</string>
<key>CFBundleName</key><string>$NAME</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$2</string>
<key>CFBundleVersion</key><string>$3</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>LSUIElement</key><true/>
<key>SUFeedURL</key><string>http://127.0.0.1:$PORT/$4/appcast.xml</string>
<key>SUPublicEDKey</key><string>$PUBKEY</string>
<key>SURequireSignedFeed</key><true/>
<key>SUVerifyUpdateBeforeExtraction</key><true/>
<key>SUEnableAutomaticChecks</key><true/>
<key>SUScheduledCheckInterval</key><integer>86400</integer>
<key>SUAutomaticallyUpdate</key><true/>
<key>SpikeReport</key><string>$T/report.log</string>
</dict></plist>
EOF
}
dr() { codesign -d -r- "$1" 2>&1 | grep 'designated =>' | sed 's/^# //'; }

say "== feed key (Ed25519 in a file; no keychain) and server on 127.0.0.1"
PUBKEY="$("$BIN/SpikeKeygen" "$T/ed25519.key")"
PORT="$(python3 -I -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')"
mkdir -p "$T/feed/main"
python3 -I -m http.server "$PORT" --bind 127.0.0.1 --directory "$T/feed" >"$T/server.log" 2>&1 &
SERVER_PID=$!

say "== build A (0.0.1) and B (0.0.2) and sign them"
make_app "$T/A" 0.0.1 1 main && make_app "$T/B" 0.0.2 2 main
if ! sign_app "$SIGNER" "$T/A/$NAME.app" || ! sign_app "$SIGNER" "$T/B/$NAME.app"; then
  tail -5 "$T/sign.log"
  result a "NEEDS HANDS" "codesign could not use the identity unattended (see the sign log above)"
  exit 2
fi
codesign --verify --strict --deep "$T/B/$NAME.app" && say "  codesign --verify --strict --deep: valid"

say "== (a) designated requirements"
DRA="$(dr "$T/A/$NAME.app")" DRB="$(dr "$T/B/$NAME.app")"
say "  A: $DRA"; say "  B: $DRB"
mkdir -p "$T/adhocA" "$T/adhocB"
ditto "$T/A/$NAME.app" "$T/adhocA/$NAME.app"; ditto "$T/B/$NAME.app" "$T/adhocB/$NAME.app"
sign_app - "$T/adhocA/$NAME.app"; sign_app - "$T/adhocB/$NAME.app"
say "  ad hoc A: $(dr "$T/adhocA/$NAME.app")"; say "  ad hoc B: $(dr "$T/adhocB/$NAME.app")"
if [ "$SIGNER" = - ]; then result a "NEEDS HANDS" "ad hoc A and B differ by cdhash; a stable identity needs UP0_IDENTITY"
elif [ "$DRA" = "$DRB" ] && [ -n "$DRA" ]; then result a PASS "A and B share one designated requirement"
else result a FAIL "A and B differ"; fi

say "== feed: B zipped, the archive and the appcast signed with the file key"
ditto -c -k --sequesterRsrc --keepParent "$T/B/$NAME.app" "$T/feed/main/B.zip"
SIG="$("$TOOLS/sign_update" --ed-key-file "$T/ed25519.key" "$T/feed/main/B.zip")"
cat >"$T/feed/main/appcast.xml" <<EOF
<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
<channel><title>UP0</title>
<item><title>0.0.2</title><sparkle:version>2</sparkle:version>
<sparkle:shortVersionString>0.0.2</sparkle:shortVersionString>
<pubDate>$(LC_ALL=C date -u '+%a, %d %b %Y %H:%M:%S +0000')</pubDate>
<enclosure url="http://127.0.0.1:$PORT/main/B.zip" type="application/octet-stream" $SIG/>
</item></channel></rss>
EOF
"$TOOLS/sign_update" --ed-key-file "$T/ed25519.key" --disable-signing-warning "$T/feed/main/appcast.xml"
"$TOOLS/sign_update" --verify --ed-key-file "$T/ed25519.key" "$T/feed/main/appcast.xml" >/dev/null 2>&1 &&
  say "  sign_update --verify: the appcast's embedded signature is valid"
for _ in $(seq 1 20); do curl -fsS -o /dev/null "http://127.0.0.1:$PORT/main/appcast.xml" && break; sleep 0.3; done

# cycle <label> <mode>: installs a fresh copy of A, sets the mode, runs it, waits for the outcome.
cycle() {
  local dir="$T/$1" app="$T/$1/$NAME.app"
  mkdir -p "$dir"; ditto "$T/A/$NAME.app" "$app"
  say "=== cycle $1" >>"$T/report.log"
  printf '%s' "$2" >"$T/report.log.mode"
  "$app/Contents/MacOS/$NAME" >>"$T/app.out" 2>&1 &
  APP_PID=$!
}
show_report() { sed -n "/=== cycle $1/,\$p" "$T/report.log" | cut -d' ' -f2- | sed "s|$T|<tmp>|g; s/^/  /"; }
plist_version() { /usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$1/Contents/Info.plist"; }

say "== (b) A checks, installs and relaunches, unattended"
cycle now now
await "^[0-9.]* 0.0.2 launched $T/now/" 90; show_report now
APP="$T/now/$NAME.app"
if grep -q "0.0.2 launched $T/now/" "$T/report.log" && [ "$(plist_version "$APP")" = 0.0.2 ] &&
  codesign --verify --strict --deep "$APP" && [ "$(dr "$APP")" = "$DRB" ]; then
  result b PASS "[$LABEL] B relaunched and reported 0.0.2; the bundle in place is B, valid"
else result b FAIL "see the report above"; fi

say "== (d) fetched quietly, installed when the app quits, not relaunched"
cycle onquit onquit
wait "$APP_PID" 2>/dev/null
APP="$T/onquit/$NAME.app"
for _ in $(seq 1 60); do [ "$(plist_version "$APP" 2>/dev/null)" = 0.0.2 ] && break; sleep 1; done
sleep 5
RELAUNCHED="$(grep -c "0.0.2 launched $T/onquit/" "$T/report.log")"
"$APP/Contents/MacOS/$NAME" >>"$T/app.out" 2>&1
show_report onquit
if grep -q "delegate install-on-quit" "$T/report.log" && [ "$RELAUNCHED" = 0 ] &&
  grep -q "0.0.2 launched $T/onquit/" "$T/report.log"; then
  result d PASS "[$LABEL] no window, installed after quit, not relaunched; started by hand it reports 0.0.2"
else result d FAIL "relaunched=$RELAUNCHED; see the report above"; fi

say "== (c) Gatekeeper's assessment, a read-only disk image, translocation"
QA="$T/quarantined"; mkdir -p "$QA"; ditto "$T/A/$NAME.app" "$QA/$NAME.app"
QV="0083;$(printf %x "$(date +%s)");UP0;"
xattr -w com.apple.quarantine "$QV" "$QA/$NAME.app"
hdiutil create -quiet -fs APFS -volname UP0 -srcfolder "$T/A" "$T/A.dmg"
sign_one "$SIGNER" "$T/A.dmg"
cp "$T/A.dmg" "$T/Aq.dmg"; xattr -w com.apple.quarantine "$QV" "$T/Aq.dmg"
for target in "$T/A/$NAME.app" "$QA/$NAME.app"; do
  say "  spctl --assess --type execute ${target#"$T/"}: $(spctl --assess --type execute -vv "$target" 2>&1 | sed "s|$T/||" | tr '\n' ' ')"
done
for target in "$T/A.dmg" "$T/Aq.dmg"; do
  say "  spctl --assess --type open --context context:primary-signature ${target#"$T/"}: $(spctl --assess --type open --context context:primary-signature -vv "$target" 2>&1 | sed "s|$T/||" | tr '\n' ' ')"
done
MNT="$T/mnt"; mkdir -p "$MNT"
hdiutil attach -quiet -readonly -nobrowse -mountpoint "$MNT" "$T/A.dmg"
say "=== cycle readonly" >>"$T/report.log"; printf now >"$T/report.log.mode"
"$MNT/$NAME.app/Contents/MacOS/$NAME" >>"$T/app.out" 2>&1
show_report readonly
hdiutil detach -quiet -force "$MNT" && MNT=""
if grep -A20 "=== cycle readonly" "$T/report.log" | grep -q "driver error"; then
  result c "NEEDS HANDS" "assessments above; read-only: Sparkle refuses with the error above; translocation needs a person (findings)"
else result c FAIL "the read-only run did not end in an error"; fi

say "== (e) the framework's windows replaced"
if grep -q "driver update-found" "$T/report.log" && ! grep -q "driver permission-request" "$T/report.log"; then
  result e PASS "SPUUserDriver answered every step; no framework window was made"
else result e FAIL "see the report"; fi

say "== (f) size"
FWK="$(du -sk "$T/A/$NAME.app/Contents/Frameworks/Sparkle.framework" | cut -f1)"
APPK="$(du -sk "$T/A/$NAME.app" | cut -f1)"
ditto -c -k --sequesterRsrc --keepParent "$T/A/$NAME.app/Contents/Frameworks/Sparkle.framework" "$T/fw.zip"
say "  Sparkle.framework ${FWK} KB on disk, $(($(stat -f %z "$T/fw.zip") / 1024)) KB zipped;" \
  "the whole app ${APPK} KB, $(($(stat -f %z "$T/feed/main/B.zip") / 1024)) KB zipped"
result f PASS "measured"

result g "NEEDS HANDS" "a privacy grant cannot be given by a script; Will's steps are in the findings"
say "app output (stderr of every run): $(wc -l <"$T/app.out" | tr -d ' ') lines"
grep -i "error\|fail" "$T/app.out" | head -5 | cut -c1-200 | sed 's/^/  /'
# A FAIL anywhere makes the run fail; NEEDS HANDS does not.
[ "$FAILS" = 0 ] || exit 1
