#!/bin/bash
# Spike DO0. Builds the probe into a temporary folder and runs it.
#   spikes/drag-out/run.sh [runs]   scripted runs (no window, no focus), then the timing summary
#   spikes/drag-out/run.sh hand     a window for the hand check; drop into the printed folder
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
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
echo "600 saves: $(grep -o 'page answer .*' "$tmp/events.log")"
# Per run: the first dragged event outside the view, the page's call reaching the native side,
# and the drag session beginning (all on the native clock, ms).
awk '
  / run [0-9]+ start/ { n++; cross = call = begin = 0 }
  /first-dragged-outside/ && !cross { cross = $1 }
  /native beginFileDrag/ && !call { call = $1 }
  /session-willBegin|would-begin-session/ && !begin { begin = $1 }
  / run [0-9]+ end/ {
    printf "run %d cross->call %s ms, cross->session (or would-begin) %s ms\n", n,
      (call ? sprintf("%.2f", call - cross) : "none"), (begin ? sprintf("%.2f", begin - cross) : "none")
  }' "$tmp/events-scripted.log"
