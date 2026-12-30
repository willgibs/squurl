# Sourced by smoke.sh. The built Debug app, started as a person starts it (no --smoke), always on a
# temporary support folder of its own (SQUURL_SUPPORT): never the person's folders, socket or
# browsers. Every process it starts it stops by its own id. Each copy runs with --off-screen (a
# debug-build flag): its window is made, with its frame and zoomed state, but never shown, and the
# system may not make the app active, so the person at the Mac is not disturbed.

debug_checks() {
  # Absolute and physical, so every copy this run starts carries this checkout's own path in its
  # command line and the leftover check below counts only those: another session may be running the
  # Debug app from its own worktree at the same time, under the same relative path.
  local app release="$2" ok=0
  app="$(cd "$1" && pwd -P)"
  local bin="$app/Contents/MacOS/Squurl" cli="$app/Contents/Helpers/squurl"
  local plist="$app/Contents/Info.plist" sandbox first second t frame want got b name sized sx sy sw sh
  pass() { echo "smoke: ok   $1"; }
  fail() { echo "smoke: FAIL $1"; ok=1; }

  # The name a person sees; the release build's is unchanged.
  got="$(plutil -extract CFBundleDisplayName raw "$plist")/$(plutil -extract CFBundleName raw "$plist")"
  [ "$got" = "Squurl Debug/Squurl Debug" ] && pass "the Debug app is named Squurl Debug" ||
    fail "the Debug app's names are $got"
  got="$(plutil -extract CFBundleName raw "$release/Contents/Info.plist")"
  [ "$got" = "Squurl" ] && pass "the release app is named Squurl" || fail "the release app is named $got"

  # The icon (native/App/AppIcon.icon, compiled by actool): named in Info.plist and in the bundle.
  for b in "$release" "$app"; do
    [ "$b" = "$app" ] && name="the Debug app" || name="the release app"
    got="$(plutil -extract CFBundleIconName raw "$b/Contents/Info.plist" 2>/dev/null)/$(plutil -extract CFBundleIconFile raw "$b/Contents/Info.plist" 2>/dev/null)"
    if [ "$got" = "AppIcon/AppIcon" ] && [ -s "$b/Contents/Resources/Assets.car" ] && [ -s "$b/Contents/Resources/AppIcon.icns" ]; then
      pass "$name carries its icon"
    else fail "$name's icon: Info.plist names $got"; fi
    # The icon Finder gives a collection saved as a file, by the name its type has in Info.plist.
    got="$(plutil -extract UTExportedTypeDeclarations.1.UTTypeIconFile raw "$b/Contents/Info.plist" 2>/dev/null)"
    [ -n "$got" ] && [ -s "$b/Contents/Resources/$got.icns" ] && pass "$name carries the icon of its files" ||
      fail "$name has no icon for its files: Info.plist names '$got'"
  done

  # Short, so the socket path fits sun_path.
  sandbox="$(mktemp -d "${TMPDIR:-/tmp}/sqd.XXXXXX")"
  # Starts the app on the sandbox; sets `pid`.
  start() {
    SQUURL_SUPPORT="$sandbox" "$bin" --off-screen >>"$sandbox.log" 2>&1 &
    pid=$!
  }
  serving() {
    local i
    for i in $(seq 1 240); do
      [ -S "$sandbox/run/core.sock" ] && return 0
      kill -0 "$1" 2>/dev/null || return 1
      sleep 0.5
    done
    return 1
  }
  # Waits up to $2 seconds for process $1 to end; sets `code`; kills it (ours) on timeout.
  ended() {
    local i
    for i in $(seq 1 $(($2 * 10))); do
      kill -0 "$1" 2>/dev/null || {
        code=0
        wait "$1" || code=$?
        return 0
      }
      sleep 0.1
    done
    kill -9 "$1" 2>/dev/null || true
    wait "$1" 2>/dev/null || true
    code=timeout
    return 1
  }
  # A quit as a logout or `kill` sends it; the app must end on its own and remove its socket.
  quit() {
    kill -TERM "$1"
    ended "$1" 60 || true
    [ "$code" = 0 ] && [ ! -e "$sandbox/run/core.sock" ]
  }
  field() { plutil -extract "$1" raw "$sandbox/window.json" 2>/dev/null | cut -d. -f1; }
  placement() { echo "$(field x),$(field y),$(field width),$(field height),$(field zoomed)"; }
  write_placement() {
    printf '{"x":%s,"y":%s,"width":%s,"height":%s,"zoomed":%s}' "$@" >"$sandbox/window.json"
  }

  smaller() { echo $(($1 < $2 ? $1 : $2)); }
  larger() { echo $(($1 > $2 ? $1 : $2)); }
  # The visible frame (x y width height, without the menu bar and Dock) of the screen that holds a
  # point, or of the first screen. Read only: osascript shows nothing and takes no focus. AppKit
  # writes each rectangle out as text: read as nested values, one once came back with no size.
  screen_at() {
    osascript -l JavaScript -e 'function run(argv) {
      ObjC.import("AppKit");
      const [x, y] = argv.map(Number);
      const read = (rect) => $.NSStringFromRect(rect).js.match(/-?[0-9.]+/g).map(Number);
      const holds = ([left, bottom, width, height]) =>
        x >= left && x < left + width && y >= bottom && y < bottom + height;
      const screens = $.NSScreen.screens.js;
      const it = screens.find((screen) => holds(read(screen.frame))) ?? screens[0];
      const [left, bottom, width, height] = read(it.visibleFrame);
      return [Math.ceil(left), Math.ceil(bottom), Math.floor(width), Math.floor(height)].join(" ");
    }' -- "$@"
  }

  # One copy per folder: a second copy hands over to the first and exits 0 at once.
  start
  first=$pid
  if serving "$first"; then
    t=$SECONDS
    start
    second=$pid
    if ended "$second" 30 && [ "$code" = 0 ]; then
      pass "a second copy exits 0 in $((SECONDS - t)) s"
    else
      fail "a second copy did not exit 0 within 30 s (exit $code)"
    fi
    kill -0 "$first" 2>/dev/null && pass "the first copy is still running" || fail "the first copy ended"
    for t in $(seq 1 50); do grep -q "asked to show the window" "$sandbox.log" && break; sleep 0.1; done
    grep -q "asked to show the window" "$sandbox.log" && pass "the first copy heard the hand-over" ||
      fail "the first copy never heard the hand-over"
    # Off screen no frame comes, so the page never says it drew: the window is still given its
    # appearance, at the limit (WindowReveal.limit, 2 s) and not before it.
    for t in $(seq 1 100); do grep -q "^window shown: " "$sandbox.log" && break; sleep 0.1; done
    got="$(grep -m1 "^window shown: " "$sandbox.log" || true)"
    t="$(printf '%s' "$got" | sed -n 's/^window shown: the limit, \([0-9.]*\) s$/\1/p')"
    if [ -n "$t" ] && awk -v s="$t" 'BEGIN { exit !(s >= 2) }'; then
      pass "a page that never draws still gets its window at the limit ($t s)"
    else
      fail "a page that never draws: ${got:-the window was never shown}"
    fi
    got="$(lsappinfo info -only applicationtype "$(lsappinfo find pid="$first")" | tr -d '"')"
    case "$got" in *BackgroundOnly*) pass "the checked copy has no Dock icon and cannot take the focus" ;;
    *) fail "the checked copy is $got" ;; esac
    got="$(SQUURL_SUPPORT="$sandbox" "$cli" status 2>&1 | head -1)"
    [ "$got" = "Squurl: open" ] && pass "the first copy still answers on its socket" ||
      fail "the first copy's socket: $got"
    # Matched as a fixed string: pgrep reads its pattern as a regular expression.
    got="$(pgrep -f "$(printf '%s' "$app/Contents/" | sed 's/[][\.*^$+?(){}|]/\\&/g')" | grep -vx "$first" || true)"
    [ -z "$got" ] && pass "the second copy left no process behind" || fail "processes left: $got"
    got="$(ls "$sandbox/run" | tr '\n' ' ')"
    [ "$got" = "app.lock core.sock " ] && pass "the run folder holds only the first copy's lock and socket" ||
      fail "the run folder holds $got"
    quit "$first" && pass "the first copy quits on SIGTERM" || fail "the first copy's quit: exit $code"
  else
    fail "the Debug app never served on its sandbox"
    kill -9 "$first" 2>/dev/null || true
  fi

  # A picture and a PDF opened with the app as it launches wait for its library and reach it as a
  # drop does (the page's own ingest, which takes them when it starts). The open-documents event goes to
  # this copy by its process id, as soon as the copy can receive it: no LaunchServices launch
  # (which could start a copy on the real folder), no Finder, no pointer. Sent before the page
  # starts, since an off-screen window never draws the frame that delivers a shell event: the
  # page's start ask takes it, waiting for the library if it is still opening.
  t="$sandbox/opened"
  mkdir -p "$t"
  python3 -I -c 'import os,struct,sys,zlib
c=lambda k,d:struct.pack(">I",len(d))+k+d+struct.pack(">I",zlib.crc32(k+d))
px=os.urandom(3)
raw=b"".join(b"\0"+px*8 for _ in range(8))
open(sys.argv[1],"wb").write(b"\x89PNG\r\n\x1a\n"+c(b"IHDR",struct.pack(">IIBBBBB",8,8,8,2,0,0,0))+c(b"IDAT",zlib.compress(raw))+c(b"IEND",b""))
open(sys.argv[2],"wb").write(b"%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 300]>>endobj\ntrailer<</Root 1 0 R>>\n%"+px.hex().encode()+b"\n%%EOF\n")' "$t/Opened file.png" "$t/Opened file.pdf"
  start
  first=$pid
  osascript -l JavaScript -e 'function run(argv) {
    ObjC.import("Foundation");
    const target = $.NSAppleEventDescriptor.descriptorWithProcessIdentifier(Number(argv[0]));
    for (let i = 0; i < 600; i++) {
      const event = $.NSAppleEventDescriptor.appleEventWithEventClassEventIDTargetDescriptorReturnIDTransactionID(
        0x61657674, 0x6f646f63, target, -1, 0);
      const files = $.NSAppleEventDescriptor.listDescriptor;
      for (const file of argv.slice(1))
        files.insertDescriptorAtIndex($.NSAppleEventDescriptor.descriptorWithFileURL($.NSURL.fileURLWithPath(file)), 0);
      event.setParamDescriptorForKeyword(files, 0x2d2d2d2d);
      // No reply is awaited (kAENoReply): a send that waits gets none from the app and sends
      // the file again every 5 seconds. Until the copy can receive, the send fails at once.
      const reply = event.sendEventWithOptionsTimeoutError(1, 5, Ref());
      if (!reply.isNil()) return "sent";
      delay(0.05);
    }
    return "not sent";
  }' "$first" "$t/Opened file.png" "$t/Opened file.pdf" >"$t/send.log" 2>&1 || true
  if serving "$first"; then
    for opened in "Opened file.png" "Opened file.pdf"; do
      got=""
      for i in $(seq 1 600); do
        got="$(find "$sandbox/Main.squurllibrary/originals" -type f \
          -exec cmp -s "$t/$opened" {} \; -print 2>/dev/null | head -1)"
        [ -n "$got" ] && break
        sleep 0.1
      done
      [ -n "$got" ] && pass "a file opened with the app is in its library (${opened##*.})" ||
        fail "a file opened with the app never reached its library (${opened##*.}; $(head -c 100 "$t/send.log"); $(grep "files, held" "$sandbox.log" | tail -1))"
    done
    quit "$first" || fail "a quit after a file was opened: exit $code"
  else
    fail "the Debug app never served on its sandbox (opened files)"
    kill -9 "$first" 2>/dev/null || true
  fi
  rm -rf "$t"

  # Two copies started at the same instant: exactly one serves, the other exits 0.
  start
  first=$pid
  start
  second=$pid
  for t in $(seq 1 300); do
    kill -0 "$first" 2>/dev/null || { t="$first"; first=$second; second=$t; break; }
    kill -0 "$second" 2>/dev/null || break
    sleep 0.1
  done
  # `second` is now the one that ended, if one did.
  if ! kill -0 "$second" 2>/dev/null && ended "$second" 1 && [ "$code" = 0 ] &&
    serving "$first"; then
    pass "two copies at once: one serves, the other exits 0"
    quit "$first" || fail "the copy serving after two at once: exit $code"
  else
    fail "two copies at once: the second's exit $code, the first $(kill -0 "$first" 2>/dev/null && echo running || echo gone)"
  fi
  kill -9 "$first" "$second" 2>/dev/null || true

  # A SIGTERM as soon as the app has taken its instance lock (main.swift, after it starts
  # watching signals and before it has finished launching) quits as Quit does. The lock file is
  # removed first (nothing holds it), so its return marks that moment.
  rm -f "$sandbox/run/app.lock"
  start
  first=$pid
  for t in $(seq 1 3000); do
    [ -e "$sandbox/run/app.lock" ] && break
    sleep 0.01
  done
  if quit "$first"; then pass "a SIGTERM during launch quits as Quit does"; else
    fail "a SIGTERM during launch: exit $code, socket left: $([ -e "$sandbox/run/core.sock" ] && echo yes || echo no)"
  fi

  # The window comes back where it was, zoomed or not, and onto a screen when it was off every one.
  frame="$(placement)"
  if [ -n "$(field width)" ]; then
    # Smaller than the default window and inside the screen it opened on, whatever that screen's
    # size: a saved frame larger than its screen is refitted (WindowPlacement.restore), which is
    # not what these launches check.
    sized=no
    for t in $(seq 1 20); do
      got="$(screen_at $(($(field x) + $(field width) / 2)) $(($(field y) + $(field height) / 2)) 2>&1 || true)"
      echo "smoke: the screen this runs on reads as ${got:-nothing}"
      read -r sx sy sw sh <<<"$got"
      # At least the window's smallest size: a screen without it has not been read.
      [[ "$got" =~ ^-?[0-9]+\ -?[0-9]+\ [0-9]+\ [0-9]+$ ]] && [ "$sw" -ge 720 ] && [ "$sh" -ge 500 ] &&
        sized=yes && break
      sleep 0.5
    done
    if [ "$sized" = no ]; then
      fail "the screen this runs on gave no size in ten seconds: ${got:-nothing}"
      sx=0 sy=0 sw=1024 sh=640
    fi
    want="$(($(larger "$(field x)" "$sx") + 31)),$(larger $(($(field y) - 23)) "$sy")"
    want="$want,$(($(smaller "$(field width)" "$sw") - 64)),$(($(smaller "$(field height)" "$sh") - 48))"
    for zoomed in false true; do
      IFS=, read -r -a parts <<<"$want"
      write_placement "${parts[@]}" "$zoomed"
      start
      first=$pid
      serving "$first" || true
      quit "$first" || fail "a quit with the window restored: exit $code"
      got="$(placement)"
      [ "$got" = "$want,$zoomed" ] && pass "the window's frame survives a quit (zoomed $zoomed)" ||
        fail "the window's frame: saved $want,$zoomed, came back $got"
    done
    write_placement -100000 400 "$(echo "$want" | cut -d, -f3)" 700 false
    start
    first=$pid
    serving "$first" || true
    quit "$first" || fail "a quit with the window off screen: exit $code"
    if [ "$(field x)" -gt -10000 ] && [ "$(field width)" = "$(echo "$want" | cut -d, -f3)" ]; then
      pass "a window off every screen comes back onto one ($(placement))"
    else
      fail "a window off every screen came back at $(placement)"
    fi
  else
    fail "the first launch saved no window frame ($frame)"
  fi

  # The appearance last set is given to the app before its window is made at the next launch, and
  # the page's own choice (window.appearance in preferences.json, which its boot sends) replaces it
  # for the launch after. The order, not the pixels: an off-screen window never draws.
  printf '%s' '{"appearance":"dark"}' >"$sandbox/appearance.json"
  printf '%s' '{"window.appearance":"\"light\""}' >"$sandbox/preferences.json"
  # The appearance lines a copy wrote after line $1 of the log.
  told() { tail -n "+$(($1 + 1))" "$sandbox.log" | grep "^appearance before the window: " | tr '\n' ' ' || true; }
  # Waits up to 10 s for line $1 in the log after line $2.
  seen() {
    for t in $(seq 1 100); do
      tail -n "+$(($2 + 1))" "$sandbox.log" | grep -x "$1" >/dev/null && return 0
      sleep 0.1
    done
    return 1
  }
  b="$(wc -l <"$sandbox.log")"
  start
  first=$pid
  want=no
  if seen "appearance before the window: dark" "$b" && serving "$first"; then
    for t in $(seq 1 600); do
      [ "$(cat "$sandbox/appearance.json")" = '{"appearance":"light"}' ] && want=yes && break
      sleep 0.1
    done
  fi
  got="$(told "$b")and the file $(cat "$sandbox/appearance.json")"
  quit "$first" || fail "a quit after the page set its appearance: exit $code"
  if [ "$want" = yes ]; then
    b="$(wc -l <"$sandbox.log")"
    start
    first=$pid
    seen "appearance before the window: light" "$b" && want=light
    serving "$first" || true
    quit "$first" || fail "a quit with the page's appearance applied: exit $code"
    got="$got, then $(told "$b")"
  fi
  [ "$want" = light ] && pass "the appearance last set is applied before the window, and the page's replaces it" ||
    fail "the appearance before the window: $got"

  rm -rf "$sandbox" "$sandbox.log"
  return "$ok"
}
