#!/usr/bin/env bash
# `just bench-boards [boards] [what] [rounds]`: how large boards feel in the real app on the real
# core (ShellBoardsBench.swift): opening, panning, zooming, dragging, leaving, presenting; the medians of three
# rounds, their spread, and the Mac's load beside each.
#   boards  `<kind>-<things>`, with commas between: photos, notes (and links), texts, pages (saved
#           pages) or mix (all of them, with frames and arrows). Default: mix-500,mix-5000 (about a
#           minute). `all`: every kind at 100, 500, 2,000 and 5,000 (about fifteen).
#   what    feel (default); picture: each board drawn as a picture; memory: what opening a board
#           takes and what leaving it gives back, read from outside as `just bench` does.
# It uses the Release app as it is built and shows nothing: the window is ordered in where no one
# sees it and the app never takes the focus (UnseenWindow). A run whose window was moved fails, also
# when it was put back at once: screens that change spoil the times of its frames. The library is
# made once, in a temporary folder; with SQUURL_BENCH_BOARDS_LIBRARY=<folder> it is kept there and
# used again.
# It judges nothing and prints when the Mac is too busy for its numbers to count.
set -euo pipefail
if [ -z "${SQUURL_SLOT_HELD:-}" ]; then exec scripts/slot "$0" "$@"; fi

boards="${1:-mix-500,mix-5000}"
what="${2:-feel}"
rounds="${3:-3}"
if [ "$boards" = all ]; then
  boards=""
  for kind in photos notes texts mix pages; do
    for size in 100 500 2000 5000; do boards="$boards${boards:+,}$kind-$size"; done
  done
fi
case "$what" in feel | picture | memory) ;; *) echo "bench-boards: feel, picture or memory" >&2; exit 64 ;; esac

app=native/.build/xcode/Build/Products/Release/Squurl.app
bin="$app/Contents/MacOS/Squurl"
helper=native/.build/release/squurl-bench
for need in "$bin" "$helper"; do
  [ -x "$need" ] || { echo "bench-boards: $need is missing; run 'just build' first" >&2; exit 1; }
done
# The app that will be opened, not the source beside it: one built before its window was kept in
# place (UnseenKeeper) could leave it lying on a screen.
grep -qa UnseenKeeper "$bin" || {
  echo "bench-boards: REFUSED: this app does not put its unseen window back when macOS moves it; rebase on main and run 'just build'" >&2
  exit 64
}

# The run must leave the real folders as it found them.
source "$(dirname "$0")/real-folders.sh"
tmp="$(mktemp -d "${TMPDIR:-/tmp}/squurl-boards.XXXXXX")"
pid=""
cleanup() {
  local status=$?
  if [ -n "$pid" ]; then kill -TERM "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi
  rm -rf "$tmp"
  exit "$status"
}
trap cleanup EXIT

library="${SQUURL_BENCH_BOARDS_LIBRARY:-$tmp/library}/Boards.squurllibrary"
mkdir -p "$(dirname "$library")"
if [ ! -e "$library" ]; then
  echo "making a library of 5,000 pictures..."
  "$helper" fill "$library" 5000 500 2> /dev/null
fi

args=(--bench-boards "$boards" --bench-rounds "$rounds" --library "$library")
[ "$what" = picture ] && args+=(--bench-pictures)
[ "$what" = memory ] && mkdir -p "$tmp/memory" && args+=(--bench-memory "$tmp/memory")
launched=$(date +%s)
"$bin" "${args[@]}" > "$tmp/out" 2> "$tmp/err" &
pid=$!
if [ "$what" = memory ]; then
  # The app says when, and goes on once the file it named is there.
  while kill -0 "$pid" 2>/dev/null; do
    key="$(grep '^boards: read the memory now' "$tmp/out" | tail -n 1 | cut -f2 || true)"
    if [ -n "$key" ] && [ ! -e "$tmp/memory/$key" ]; then
      lsappinfo list | "$helper" memory "$pid" "$launched" > "$tmp/read" 2>&1 || true
      mv "$tmp/read" "$tmp/memory/$key"
    fi
    sleep 0.2
  done
fi
wait "$pid" || true
pid=""
failed=0
grep '^boards: FAIL' "$tmp/out" >&2 && failed=1
# Every line as it came, kept for a closer look: the memory of each process, each round.
if [ -n "${SQUURL_BENCH_BOARDS_LINES:-}" ]; then
  { cat "$tmp/out"; [ "$what" != memory ] || grep -r . "$tmp/memory"; } >> "$SQUURL_BENCH_BOARDS_LINES"
fi
node native/App/scripts/bench-boards-table.mjs "$what" "$tmp/out" "$tmp/memory"
real_folders_same bench-boards || failed=1
exit "$failed"
