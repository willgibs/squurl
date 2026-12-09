#!/bin/bash
# just release <version>: every file of a release under dist/<version>/, signed inside out with
# SQUURL_SIGN_IDENTITY, the update and the feed signed with SQUURL_UPDATE_KEY_FILE. Then the
# feed, the install script and release.json are copied into release/ and the version's date is
# written into release/changes.json, all left uncommitted for the person releasing.
# It makes no network call, makes or changes no keychain, shows no window and mounts nothing that
# Finder shows. (docs/adr/0012-release-files-and-where-they-are-served.md)
#
# just release --rehearsal <version>: the same files signed ad hoc with a throwaway update key,
# into a temporary folder, without the four checks of the tree; then checks them, runs
# `just update-test`, and removes everything it made. Prints `rehearsal: ok|FAIL <step>` lines,
# then `LEFT BEHIND (empty lines mean nothing):` and `END`; exit 0 only when all passed.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
ROOT="$(pwd -P)"
say() { printf '%s\n' "$*"; }
refuse() { printf '%s\n' "$*" >&2; exit 1; }
rel() { node scripts/release/release.ts "$@"; }

REHEARSAL=0
if [ "${1:-}" = --rehearsal ]; then REHEARSAL=1; shift; fi
[ $# -eq 1 ] || refuse "usage: just release <version>, or just release --rehearsal <version>"
V="$1"
NUM="$(rel number "$V")" || exit 1

if [ "$REHEARSAL" = 0 ]; then
  [ -z "$(git status --porcelain)" ] ||
    refuse "The working tree has changes. Commit or stash them, then run just release again."
  rel check-tree "$V" || exit 1
  [ -n "${SQUURL_SIGN_IDENTITY:-}" ] || refuse "Set SQUURL_SIGN_IDENTITY to the SHA-1 of the signing identity."
  [[ "$SQUURL_SIGN_IDENTITY" =~ ^[0-9A-Fa-f]{40}$ ]] ||
    refuse "SQUURL_SIGN_IDENTITY must be the 40-character SHA-1 of an identity."
  { [ -n "${SQUURL_UPDATE_KEY_FILE:-}" ] && [ -f "$SQUURL_UPDATE_KEY_FILE" ]; } ||
    refuse "Set SQUURL_UPDATE_KEY_FILE to the update key's file."
  case "$(realpath "$SQUURL_UPDATE_KEY_FILE")" in "$ROOT"/*)
    refuse "The update key's file is inside the repository. Keep it outside, then run just release again." ;;
  esac
  rel check-key "$SQUURL_UPDATE_KEY_FILE" || exit 1
fi

DMGBUILD="$ROOT/tools/release/.venv/bin/dmgbuild"
[ -x "$DMGBUILD" ] || refuse "The release tools are missing. Run just release-tools first."
TOOLS=native/.build/artifacts/sparkle/Sparkle/bin
[ -x "$TOOLS/sign_update" ] ||
  refuse "sign_update is not in $TOOLS. Fetch the Swift packages first: just resolve-native."
for pin in $(python3 -I -c 'import json, sys; print(" ".join(p["location"].rstrip("/").removesuffix(".git").rsplit("/", 1)[-1] for p in json.load(open(sys.argv[1]))["pins"]))' native/Package.resolved); do
  { [ -d "native/.build/checkouts/$pin" ] && [ -d "native/.build/xcode/SourcePackages/checkouts/$pin" ]; } ||
    refuse "Fetch the Swift packages first: just resolve-native."
done

# Everything temporary lives in $T; the trap removes it. mktemp's failure must not leave T empty.
TMADE="$(mktemp -d "${TMPDIR:-/tmp}/squurl-release.XXXXXX")" || TMADE=""
T="$([ -n "$TMADE" ] && cd "$TMADE" && pwd -P)" || T=""
[ -n "$T" ] || refuse "error: no temporary folder"
SERVER_PID="" PORT="" MNT="" FAILS=0
LSREG=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
REAL_LIST="$(security list-keychains -d user)"
cleanup() {
  set +e
  [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null
  [ -n "$MNT" ] && hdiutil detach -quiet -force "$MNT" 2>/dev/null
  for app in "$T"/*/Squurl.app "$T"/*/*/Squurl.app "$T"/xcode/Build/Products/*/Squurl.app; do [ -d "$app" ] && "$LSREG" -u "$app" 2>/dev/null; done
  rm -rf "$T"
  if [ "$REHEARSAL" = 1 ]; then
    say "LEFT BEHIND (empty lines mean nothing):"
    [ -e "$T" ] && say "  $T"
    [ -n "$PORT" ] && lsof -nP -iTCP:"$PORT" -sTCP:LISTEN 2>/dev/null | sed 's/^/  /'
    pgrep -fl "$T/" | sed 's/^/  /'
    hdiutil info | grep -F "$T/" | sed 's/^/  /'
    [ "$(security list-keychains -d user)" = "$REAL_LIST" ] || say "  THE KEYCHAIN SEARCH LIST CHANGED"
    say "END"
  fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM
# check <name> <command…>: one rehearsal line, ok or FAIL, by the command's status.
check() {
  local name="$1"; shift
  if "$@" >/dev/null 2>&1; then say "rehearsal: ok $name"; else say "rehearsal: FAIL $name"; FAILS=$((FAILS + 1)); fi
}

OVERRIDES=()
if [ "$REHEARSAL" = 1 ]; then
  SIGNER=- KEY="$T/ed25519.key" OUT="$T/dist"
  PUB="$(rel keygen "$KEY")"
  OVERRIDES=("MARKETING_VERSION=$V" "CURRENT_PROJECT_VERSION=$NUM" "SQUURL_UPDATE_PUBLIC_KEY=$PUB")
else
  SIGNER="$SQUURL_SIGN_IDENTITY" KEY="$SQUURL_UPDATE_KEY_FILE" OUT="dist/$V"
fi
rm -rf "$OUT" && mkdir -p "$OUT"

say "== build (Release, from this tree; Swift packages only from what is already fetched)"
LOG="$T/build.log"
# pnpm checks the registry for a newer pnpm unless told not to: no network call.
{
  npm_config_update_notifier=false pnpm build &&
    swift build -c release --disable-keychain --only-use-versions-from-resolved-file --package-path native &&
    xcodegen generate --spec native/App/project.yml --project native/App --quiet &&
    xcodebuild -project native/App/Squurl.xcodeproj -scheme Squurl -configuration Release \
      -destination 'platform=macOS,arch=arm64' -derivedDataPath "$T/xcode" \
      -clonedSourcePackagesDirPath native/.build/xcode/SourcePackages \
      -disableAutomaticPackageResolution -skipPackageUpdates -quiet build "${OVERRIDES[@]}"
} >"$LOG" 2>&1 || { tail -n 30 "$LOG" >&2; refuse "error: the Release build failed"; }
APP="$T/app/Squurl.app"
mkdir -p "$T/app" && ditto "$T/xcode/Build/Products/Release/Squurl.app" "$APP"
s=0; grep -rqa -e SQUURL_SUPPORT -e SQUURL_SOCKET -e SQUURL_UPDATE_FEED "$APP/Contents" || s=$?
[ "$s" -eq 1 ] || refuse "error: the release app contains a debug-only override, or is missing (grep status $s)"
plist() { /usr/bin/plutil -extract "$1" raw "$APP/Contents/Info.plist"; }
SHORT="$(plist CFBundleShortVersionString)" BUILT="$(plist CFBundleVersion)"
[ "$SHORT" = "$V" ] && [ "$BUILT" = "$NUM" ] ||
  refuse "The built app is $SHORT ($BUILT), not $V ($NUM). Set CURRENT_PROJECT_VERSION to $NUM and commit first."

say "== sign, inside out, with one identity"
F="$APP/Contents/Frameworks/Sparkle.framework/Versions/B"
for p in "$APP/Contents/Helpers/squurl" "$APP/Contents/Helpers/SquurlNativeHost" \
  "$F/XPCServices/Installer.xpc" "$F/XPCServices/Downloader.xpc" "$F/Autoupdate" "$F/Updater.app" \
  "$APP/Contents/Frameworks/Sparkle.framework" "$APP"; do
  codesign --force --timestamp=none --sign "$SIGNER" "$p" 2>>"$T/sign.log"
done
codesign --verify --strict --deep "$APP"
codesign -d -r- "$APP" 2>/dev/null | grep -E '^#? ?designated =>' >"$OUT/requirement.txt"
say "  $(cat "$OUT/requirement.txt")"

say "== the update and its feed"
ZIP="Squurl-$V.zip" DMG="Squurl-$V.dmg"
ditto -c -k --sequesterRsrc --keepParent "$APP" "$OUT/$ZIP"
SIGNED="$("$TOOLS/sign_update" --ed-key-file "$KEY" "$OUT/$ZIP")"
rel appcast "$OUT/appcast.xml" "$V" "$SIGNED" "$(plist LSMinimumSystemVersion)" \
  "$(LC_ALL=C date -u '+%a, %d %b %Y %H:%M:%S +0000')"
"$TOOLS/sign_update" --ed-key-file "$KEY" --disable-signing-warning "$OUT/appcast.xml"
"$TOOLS/sign_update" --verify --ed-key-file "$KEY" "$OUT/appcast.xml" >/dev/null

say "== the disk image (dmgbuild writes the window's layout; Finder is never used)"
"$DMGBUILD" -s scripts/release/dmg-settings.py -D app="$APP" -D background="$ROOT/scripts/release/background.png" \
  Squurl "$OUT/$DMG" >"$T/dmg.log" 2>&1 || { tail -n 20 "$T/dmg.log" >&2; refuse "error: dmgbuild failed"; }
codesign --force --timestamp=none --sign "$SIGNER" "$OUT/$DMG"
hdiutil verify -quiet "$OUT/$DMG"

(cd "$OUT" && shasum -a 256 "$DMG" "$ZIP" >SHA256SUMS)
SUM="$(shasum -a 256 "$OUT/$ZIP" | cut -d ' ' -f 1)" ZIPBYTES="$(stat -f %z "$OUT/$ZIP")"
URL="https://github.com/willgibs/squurl-releases/releases/download/v$V/$ZIP"
rel install-script "$OUT/install.sh" scripts/release/install.sh.in "$V" "$URL" "$SUM" "$ZIPBYTES" "$OUT/requirement.txt"
TODAY="$(date +%F)"
rel release-json "$OUT/release.json" "$V" "$TODAY" "$(stat -f %z "$OUT/$DMG")"

if [ "$REHEARSAL" = 0 ]; then
  cp "$OUT/appcast.xml" "$OUT/install.sh" "$OUT/release.json" release/
  rel date-changes release/changes.json "$V" "$TODAY"
  say "== made, published nothing:"
  (cd "$OUT" && ls -1)
  say "Your steps:"
  say "  1. In willgibs/squurl-releases, create the release v$V and upload $OUT/$DMG and $OUT/$ZIP."
  say "  2. Commit release/appcast.xml, release/install.sh, release/release.json and release/changes.json."
  say "  3. Deploy the site."
  exit 0
fi

say "== rehearsal checks (nothing here starts the app)"
check "signatures (codesign --verify --strict --deep)" codesign --verify --strict --deep "$APP"
check "requirement.txt" grep -q '^# designated => cdhash H"' "$OUT/requirement.txt"
check "the feed's signature (sign_update --verify)" "$TOOLS/sign_update" --verify --ed-key-file "$KEY" "$OUT/appcast.xml"
check "hdiutil verify" hdiutil verify -quiet "$OUT/$DMG"
MNT="$T/mnt"
mkdir -p "$MNT" && hdiutil attach -quiet -readonly -nobrowse -noautoopen -mountpoint "$MNT" "$OUT/$DMG"
LISTING="$(cd "$MNT" && ls -1A | tr '\n' ' ')"
say "  the image holds: $LISTING"
listed() { [ -d "$MNT/Squurl.app" ] && [ "$(readlink "$MNT/Applications")" = /Applications ]; }
check "the image's listing" listed
hdiutil detach -quiet "$MNT" && MNT=""
check "SHA256SUMS" sh -c 'cd "$1" && shasum -a 256 -c -s SHA256SUMS' sh "$OUT"

python3 -I -m http.server 0 --bind 127.0.0.1 --directory "$OUT" >"$T/server.log" 2>&1 &
SERVER_PID=$!
for _ in $(seq 1 50); do
  PORT="$(lsof -nP -a -p "$SERVER_PID" -iTCP -sTCP:LISTEN 2>/dev/null | awk 'NR==2 { n = split($9, a, ":"); print a[n] }' || true)"
  [ -n "$PORT" ] && break; sleep 0.2
done
rel install-script "$T/install-local.sh" scripts/release/install.sh.in "$V" "http://127.0.0.1:$PORT/$ZIP" "$SUM" "$ZIPBYTES" "$OUT/requirement.txt"
mkdir -p "$T/install/apps" "$T/install/home"
HOME="$T/install/home" SQUURL_INSTALL_DIR="$T/install/apps" sh "$T/install-local.sh" 2>&1 | sed 's/^/  install.sh: /' || true
check "install.sh, then codesign --verify --strict --deep" codesign --verify --strict --deep "$T/install/apps/Squurl.app"
kill "$SERVER_PID" 2>/dev/null; wait "$SERVER_PID" 2>/dev/null || true; SERVER_PID=""

say "== just update-test (the update itself, on Debug copies of this tree)"
check "just update-test" sh -c 'just update-test >"$1" 2>&1' sh "$T/update-test.log"
sed -n '/^update-test: /,$p' "$T/update-test.log" | sed 's/^/  /' | cut -c1-200 || true
[ "$FAILS" = 0 ]
