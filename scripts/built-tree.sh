#!/usr/bin/env bash
# Remembers which committed tree the Release and Debug apps were built from, so `just smoke` does not
# build a tree it has already built (a build of an unchanged tree still takes minutes under load).
#   built-tree.sh forget <release|debug>    before a build: a build that stops halfway matches nothing
#   built-tree.sh mark <release|debug>      after a build: record the tree, if the checkout is clean and
#                                           is the tree `forget` saw (a commit during a build matches nothing)
#   built-tree.sh check <release|debug>...  exit 0 when each was built from the tree checked out now
# A checkout with any change or untracked file never matches: its tree is not what is on disk.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
dir=native/.build/xcode
tree() { [ -z "$(git status --porcelain)" ] && git rev-parse 'HEAD^{tree}'; }
app() { case "$1" in release) echo "$dir/Build/Products/Release/Squurl.app" ;; debug) echo "$dir/Build/Products/Debug/Squurl.app" ;; *) echo "unknown build '$1'" >&2; exit 2 ;; esac; }
cmd=${1:-}
shift || true
case "$cmd" in
  mark)
    a=$(app "$1")
    t=$(tree) || { rm -f "$dir/built-tree-$1"; exit 0; }
    [ -d "$a" ] && [ "$(cat "$dir/built-tree-$1.from" 2>/dev/null)" = "$t" ] || exit 0
    echo "$t" > "$dir/built-tree-$1" ;;
  forget)
    app "$1" > /dev/null
    rm -f "$dir/built-tree-$1" "$dir/built-tree-$1.from"
    if t=$(tree); then mkdir -p "$dir" && echo "$t" > "$dir/built-tree-$1.from"; fi ;;
  check)
    t=$(tree) || exit 1
    for b in "$@"; do
      [ -d "$(app "$b")" ] && [ "$(cat "$dir/built-tree-$b" 2>/dev/null)" = "$t" ] || exit 1
    done ;;
  *) echo "usage: built-tree.sh mark|forget <release|debug> | check <release|debug>..." >&2; exit 2 ;;
esac
