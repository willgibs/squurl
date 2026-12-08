#!/bin/bash
# Spike DO0. Builds the probe into a temporary folder and runs it.
#   spikes/drag-out/run.sh [runs]   scripted runs (no window, no focus, no drag session), then
#                                   the timing summary; exit 1 if a log is missing a step
#   spikes/drag-out/run.sh summary <log> <runs>   the summary alone, on a kept log
#   spikes/drag-out/run.sh hand     a window for the hand check; drop into the printed folder
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
# The summary alone, on any log: `run.sh summary <events-scripted.log> <runs>`.
summary() {
  if grep -q 'beginDraggingSession' "$1"; then
    echo "FAIL: a scripted run reached beginDraggingSession" >&2
    return 1
  fi
  # Per run: the first dragged event outside the view, the page's call reaching the native side,
  # and the session it would begin (all on the native clock, ms).
  awk -v want="$2" '
  / run [0-9]+ start/ { n++; cross = call = begin = 0 }
  /first-dragged-outside/ && !cross { cross = $1 }
  /native beginFileDrag/ && !call { call = $1 }
  /would-begin-session/ && !begin { begin = $1 }
  / run [0-9]+ end/ {
    ended++
    if (!cross || !call || !begin) { printf "run %d MISSING a step (cross %s, call %s, would-begin %s)\n", n, cross, call, begin; bad++; next }
    printf "run %d cross->call %.2f ms, cross->would-begin %.2f ms\n", n, call - cross, begin - cross
  }
  END {
    if (ended != want || n != want) { printf "FAIL: %d runs started, %d ended, %d asked for\n", n, ended, want; exit 1 }
    if (bad) { printf "FAIL: %d runs missed a step\n", bad; exit 1 }
  }' "$1"
}
if [ "${1:-}" = summary ]; then summary "$2" "${3:-10}"; exit; fi
tmp="${DRAG_OUT_TMP:-${TMPDIR:-/tmp}/sq-drag-out}"
mkdir -p "$tmp/drop-here"
swiftc -swift-version 5 -O -o "$tmp/drag-out" "$here/DragOut.swift"
if [ "${1:-}" = hand ]; then
  exec "$tmp/drag-out" "$here/page.html" "$tmp" --hand
fi
# One process per run. Scripted mode never begins a drag session (it logs the one it would
# begin): a session follows the person's real pointer over every app. The runs of 8 December
# 12:54 to 12:56 did begin sessions; they were made once and are not to be repeated.
# `hand` is for a person at the Mac only, never a script or an agent.
: > "$tmp/events-scripted.log"
for _ in $(seq "${1:-10}"); do
  "$tmp/drag-out" "$here/page.html" "$tmp" --scripted 1
  cat "$tmp/events.log" >> "$tmp/events-scripted.log"
done
# The 600-save card: the 500 limit answers before any file is resolved.
"$tmp/drag-out" "$here/page.html" "$tmp" --scripted 1 --card 2
answer="$(grep -o 'page answer .*' "$tmp/events.log" || true)"
echo "600 saves: ${answer:-NO ANSWER}"
# A scripted log that shows a session, or misses a step, fails the run (exit 1).
! grep -q 'beginDraggingSession' "$tmp/events.log" || { echo "FAIL: a session in the 600 run" >&2; exit 1; }
summary "$tmp/events-scripted.log" "${1:-10}"
[ "$answer" = "page answer badRequest" ] || { echo "FAIL: 600 saves did not answer badRequest" >&2; exit 1; }
