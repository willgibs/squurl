#!/usr/bin/env bash
# `just bench [report|window|compare]`: measures the plan's budgets (docs/plan.md section 7) on
# a library it generates in a temporary folder, prints a table and writes bench/latest.json.
# See README.md beside this script. It fixes nothing it measures.
#   (none)   no window: size, launch to the grid laid out, searches, memory, first JavaScript,
#            the site; exits 1 on a missed budget (0 when the Mac is too busy to judge)
#   report   the same, never fails
#   window   ALSO shows a Squurl window, for the first frame and the scroll: run by hand only
#   compare  times the real ingest over the socket against the writer, on 1,000 pictures
#   clicks   only how fast the interface answers common actions (judge and report time them too)
set -euo pipefail
mode="${1:-judge}"
case "$mode" in judge | report | window | compare | clicks) ;; *) echo "usage: just bench [report|window|compare|clicks]" >&2; exit 64 ;; esac

if [ -z "${SQUURL_BENCH_SLOTTED:-}" ]; then
  # Under `scripts/slot bench.sh` (the slot sets SQUURL_SLOT_HELD) this run already holds a slot:
  # a second one starved another queue for the whole bench on 20 December.
  if [ -n "${SQUURL_SLOT_HELD:-}" ]; then
    slot=(env)
    slot_try=(env)
  else
    slot=(scripts/slot)
    slot_try=(scripts/slot --try)
  fi
  if [ "$mode" = window ]; then
    # Never waits and never measures on a busy Mac: refuses before the prompt, builds and writes nothing.
    cores="$(sysctl -n hw.ncpu)"
    busy="$(sysctl -n vm.loadavg | awk '{print $2}')"
    if awk -v l="$busy" -v c="$cores" 'BEGIN { exit !(l > c) }'; then
      echo "This Mac is too busy to measure now (load $busy on $cores cores). Run just bench window again when the other jobs have ended." >&2
      exit 75
    fi
    started="$(mktemp)"
    code=0
    SQUURL_BENCH_STARTED="$started" "${slot_try[@]}" env SQUURL_BENCH_SLOTTED=1 "$0" window || code=$?
    ran=""
    [ -s "$started" ] && ran=1
    rm -f "$started"
    if [ "$code" = 75 ] && [ -z "$ran" ]; then
      echo "Other heavy jobs are running on this Mac, so the numbers would not count. Run just bench window again when they have ended." >&2
    fi
    exit "$code"
  fi
  if [ "$mode" = clicks ]; then
    echo "just bench clicks shows no window: it times the interface in headless WebKit."
  else
    echo "just bench shows no window: it starts its own copy of Squurl (no Dock icon, no focus)"
    echo "on a library it makes in a temporary folder, and leaves nothing running."
  fi
  exec env SQUURL_BENCH_SLOTTED=1 "${slot[@]}" "$0" "$mode"
fi

if [ "$mode" = window ]; then
  # Slot held. Tell the parent the run began, so a later 75 (the disk) is not read as "no slot".
  [ -n "${SQUURL_BENCH_STARTED:-}" ] && echo started > "$SQUURL_BENCH_STARTED"
  echo "This builds Squurl, makes a library of 50,000 items and then shows a Squurl window on your screen for about two minutes. The whole run takes about 28 minutes."
  echo "Press Return to start, then do not touch the Mac until the table prints."
  read -r _
fi

# How fast the interface answers common actions (apps/workbench/tests/bench/clicks.spec.ts):
# headless WebKit against the built workbench, on the mock core with 10,000 items, nothing on the
# screen. It prints its own table, fails on a missed budget, says when the Mac is too busy to
# judge (and then passes), and under `report` never fails. It writes bench/clicks.json.
clicks() {
  echo "timing how fast the interface answers common actions (headless WebKit, about two minutes)..."
  pnpm --filter @squurl/workbench build > "$1" 2>&1 || { tail -n 30 "$1"; return 1; }
  local report=""
  [ "$mode" = report ] && report=1
  SQUURL_BENCH_REPORT="$report" pnpm --filter @squurl/workbench bench
}
if [ "$mode" = clicks ]; then
  log="$(mktemp "${TMPDIR:-/tmp}/squurl-bench-clicks.XXXXXX")"
  code=0
  clicks "$log" || code=$?
  rm -f "$log"
  exit "$code"
fi

# The disk, before anything is written: what the run puts in its temporary folder (in kB: about
# 80 an item of the writer's library, measured; compare also holds 1,000 pictures and a library
# the real ingest made, about 500 an item; 300,000 for the app zipped and the logs), and 5 GB to
# spare. Short of that it ends here and judges nothing (exit 75).
case "$mode" in compare) need=$((1000 * 500 + 300000)) ;; *) need=$((50000 * 80 + 300000)) ;; esac
free="$(df -k "${TMPDIR:-/tmp}" | awk 'NR == 2 { print $4 }')"
if [ "$free" -lt $((need + 5 * 1048576)) ]; then
  gb() { awk -v k="$1" 'BEGIN { printf "%.1f", k / 1048576 }'; }
  echo "bench: this run needs about $(gb "$need") GB in its temporary folder and 5 GB to spare, but only $(gb "$free") GB are free there, so it wrote nothing." >&2
  exit 75
fi

app=native/.build/xcode/Build/Products/Release/Squurl.app
bin="$app/Contents/MacOS/Squurl"
helper=native/.build/release/squurl-bench
tmp="$(mktemp -d "${TMPDIR:-/tmp}/squurl-bench.XXXXXX")"
lines="$tmp/lines.tsv"
pid=""
cleanup() {
  local status=$?
  if [ -n "$pid" ]; then kill -TERM "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi
  rm -rf "$tmp"
  exit "$status"
}
trap cleanup EXIT

load() { sysctl -n vm.loadavg | awk '{print $2}'; }
fact() { printf 'bench\tfact\t%s\t%s\n' "$1" "$2" >> "$lines"; }
div() { awk -v n="$1" -v d="$2" 'BEGIN { printf "%.1f", n / d }'; }
figure() { printf 'bench\tfigure\t%s\t%s\t%s\t%s\n' "$1" "$2" "$(load)" "${3:-}" >> "$lines"; }

# The real folders the app could serve from: the run must leave each as it found it (smoke.sh).
support="$HOME/Library/Application Support"
real=("$support/Squurl" "$support/Squurl Debug" "$HOME/Pictures/Squurl" "$(getconf DARWIN_USER_TEMP_DIR)com.squurl.app")
for browser in "Google/Chrome" "Google/Chrome Beta" "Chromium" "Microsoft Edge" "BraveSoftware/Brave-Browser" "Arc/User Data"; do
  real+=("$support/$browser/NativeMessagingHosts")
done
# In a browser's shared NativeMessagingHosts folder: every entry's name, and the facts of Squurl's
# own `com.squurl.*` entries only (as smoke.sh does).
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

fact loadBefore "$(load)"
echo "building (just build)..."
just build > "$tmp/build.log" 2>&1 || { tail -n 30 "$tmp/build.log"; exit 1; }
# The app reads no private WebKit name: the bench finds WebKit's processes from outside it.
if strings -a "$bin" | grep -qE '_(web|gpu|network)ProcessIdentifier'; then
  echo "bench: FAIL the app names a private WebKit process id (_webProcessIdentifier, _gpuProcessIdentifier or _networkProcessIdentifier)" >&2
  exit 1
fi

# The memory after 60 idle seconds, read from outside the app while it waits to be quit: the app
# and the three WebKit processes the system's app list names after it ("<its name> Web Content",
# "<its name> Networking", "<its name> Graphics and Media"), its name taken from its own entry in
# the list. A helper is the app's when the list gives it a parent entry that is the app's or one
# of its helpers, or, with no parent given, when it started after the bench started the app; none
# or more than one of a kind is "not measured", with the reason (squurl-bench parses the list).
memory() {
  local out note=""
  if out="$(lsappinfo list | "$helper" memory "$pid" "$launched" 2>&1)"; then
    [ "$mode" = window ] || note="; window not shown"
    figure memory "${out%%$'\t'*}" "${out#*$'\t'}$note"
  else
    figure memory "" "${out#squurl-bench: }"
  fi
}

# Runs the bench copy of the app; its `bench` lines join the others. Quit in this function: by
# itself, or, once it says the memory can be read, by the bench after reading it.
run_app() {
  launched=$(date +%s)
  "$bin" "$@" > "$tmp/app.out" 2> "$tmp/app.err" &
  pid=$!
  # The app's line is ShellBench.memoryNow.
  while kill -0 "$pid" 2>/dev/null && ! grep -q '^bench: idle 60 s, measure the memory now$' "$tmp/app.out"; do sleep 1; done
  if grep -q '^bench: idle 60 s' "$tmp/app.out"; then
    memory
    kill -TERM "$pid" 2>/dev/null || true
  fi
  wait "$pid" || true
  pid=""
  # A launch figure's key ends in .$launch_size when the caller sets it (the second launch, on the
  # bigger library: launchLaidOut.50k), so the report does not file it under the first one's name.
  grep '^bench' "$tmp/app.out" | grep -v '^bench: ' |
    awk -F '\t' -v OFS='\t' -v size="${launch_size:-}" \
      'size != "" && $2 == "figure" && $3 ~ /^launch/ { $3 = $3 "." size } 1' >> "$lines" || true
  grep '^bench: FAIL' "$tmp/app.out" >&2 || true
}
frames=()
[ "$mode" = window ] && frames=(--bench-window)
lib="$tmp/library/Bench.squurllibrary"

if [ "$mode" = compare ]; then
  "$helper" art "$tmp/art" 1000
  start=$(date +%s)
  run_app --bench --bench-ingest "$tmp/art" --library "$tmp/ingest/Ingest.squurllibrary"
  echo "real ingest over the socket (wall $(($(date +%s) - start)) s, app included):"
  grep 'ingest' "$lines" | cut -f4- || true
  echo "the writer: $("$helper" fill "$lib" 1000 2>/dev/null)"
  exit 0
fi

fact model "$(sysctl -n hw.model)"
fact chip "$(sysctl -n machdep.cpu.brand_string)"
fact cores "$(sysctl -n hw.ncpu)"
fact memory "$(($(sysctl -n hw.memsize) / 1073741824)) GB"
fact macOS "$(sw_vers -productVersion)"
fact commit "$(git rev-parse --short HEAD)$(git diff --quiet HEAD || echo -dirty)"
fact launch "cold: the first launch after the bench's own build, files in the OS cache"

ditto -c -k --keepParent "$app" "$tmp/app.zip"
figure download "$(div "$(stat -f %z "$tmp/app.zip")" 1000000)" "ditto zip of Squurl.app"

ui="$app/Contents/Resources/ui"
bytes=0
for file in $(grep -oE '(src|href)="[^"]+\.js"' "$ui/index.html" | sed -E 's/^[a-z]+="\.?\/?//; s/"$//'); do
  bytes=$((bytes + $(gzip -c "$ui/$file" | wc -c)))
done
figure initialJS "$(div "$bytes" 1000)" "scripts index.html loads, gzip -6"

echo "making a library of 10,000 items..."
start=$(date +%s)
"$helper" fill "$lib" 10000 2> /dev/null
fact fill10k "$(($(date +%s) - start)) s"
echo "launching Squurl on 10,000 items, waiting for the grid${frames[0]:+ and its first frame}..."
run_app --bench-launch ${frames[@]+"${frames[@]}"} --library "$lib"

echo "adding 40,000 more items (50,000 in all)..."
start=$(date +%s)
"$helper" fill "$lib" 50000 2> /dev/null
fact fill50k "$(($(date +%s) - start)) s more"
echo "launching Squurl on 50,000 items: ${frames[0]:+the first frame and the scroll, }the searches, then 60 idle seconds for the memory..."
launch_size=50k run_app --bench ${frames[@]+"${frames[@]}"} --library "$lib"

echo "measuring the site (its page load, a few runs)..."
if pnpm --filter @squurl/site measure > "$tmp/site.log" 2>&1; then :; fi
lcp="$(grep -m1 'unthrottled' "$tmp/site.log" | sed -nE 's/.*LCP median ([0-9.]+) ms.*/\1/p')"
figure siteLCP "$lcp" "apps/site/scripts/measure.ts${lcp:+, median of its runs}"

clicked=0
clicks "$tmp/workbench.log" || clicked=$?

fact loadAfter "$(load)"
mkdir -p bench
status=0
"$helper" report "$mode" "$lines" bench/latest.json || status=$?
echo "written: bench/latest.json"
# A missed click budget fails the run as a missed budget does (report never fails).
if [ "$mode" = judge ] && [ "$status" = 0 ] && [ "$clicked" != 0 ]; then status=1; fi
if [ "$(snapshot)" != "$before" ]; then
  echo "bench: FAIL a real Squurl, library or browser folder changed during the run" >&2
  diff <(echo "$before") <(snapshot) | grep '^[<>]' | cut -c1-200 | head -n 10 >&2 || true
  exit 3
fi
exit "$status"
