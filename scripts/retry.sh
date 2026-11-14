#!/bin/sh
# Usage: scripts/retry.sh <attempts> <command...>
#
# Runs a command that can fail for reasons outside this checkout, such as Swift package
# resolution while other checkouts are resolving at the same time. It waits longer after each
# failure (3 s, 6 s, 12 s, ...) and, if every attempt fails, shows the end of the last output.
set -u
attempts=$1
shift
delay=3
log=$(mktemp)
trap 'rm -f "$log"' EXIT
i=1
while [ "$i" -le "$attempts" ]; do
  if "$@" >"$log" 2>&1; then
    exit 0
  fi
  if [ "$i" -lt "$attempts" ]; then
    sleep "$delay"
    delay=$((delay * 2))
  fi
  i=$((i + 1))
done
echo "error: failed after $attempts attempts: $*" >&2
tail -20 "$log" >&2
exit 1
