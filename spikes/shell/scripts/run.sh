#!/bin/zsh
# Runs one spike measurement and writes results/<test>[_<flags>].json.
# Usage: scripts/run.sh <test> [extra args...]   e.g. scripts/run.sh fps --no60
set -e
cd "${0:A:h}/.."
swift build -q
test_name=$1; shift
suffix=${${(j:_:)@}//-/}
out="results/${test_name}${suffix:+_$suffix}.json"
mkdir -p results
.build/debug/ShellSpike --test "$test_name" --web web --media generated --out "$out" "$@" || true
# Never leave the app running.
pkill -f '.build/debug/ShellSpike' 2>/dev/null || true
echo "$out"
