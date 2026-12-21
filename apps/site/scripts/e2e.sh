#!/usr/bin/env bash
# The site's Playwright tests (`pnpm --filter @squurl/site test:e2e`, so `just site-test`), with every server
# they start stopped however the run ends.
#
# Playwright starts scripts/serve.ts twice (playwright.config.ts), each in a process group of its own, and stops
# them only when it ends by itself or by Ctrl+C. A run stopped any other way (a gate, a closed terminal, kill -9)
# left both holding their ports, and the next run failed at once with "is already used". So:
# - each server writes "<pid> <owner>" to $SQUURL_SITE_PIDS/<port>.pid and stops itself once this script
#   ($SQUURL_SITE_OWNER) has gone, which covers the kill -9 no trap sees;
# - the trap below stops Playwright and then every server with a pid file, on any other exit;
# - before a run, a server an earlier run left is stopped, and said so.
# A process without a pid file here, or no longer running scripts/serve.ts on its file's port, is never stopped.
#
#   bash scripts/e2e.sh [playwright test arguments]
set -u
cd "$(dirname "$0")/.." || exit 1
export SQUURL_SITE_PIDS="${SQUURL_SITE_PIDS:-$PWD/node_modules/.site-servers}" SQUURL_SITE_OWNER=$$
export PATH="$PATH:$PWD/node_modules/.bin"
mkdir -p "$SQUURL_SITE_PIDS" || exit 1

alive() { kill -0 "$1" 2>/dev/null; }
# One of our servers: it still runs scripts/serve.ts on the port its pid file names.
ours() { ps -ww -o command= -p "$1" 2>/dev/null | grep -q -- "scripts/serve.ts .*--port $2\$"; }
stop() {
  kill "$1" 2>/dev/null
  for _ in $(seq 50); do alive "$1" || return 0; sleep 0.1; done
  kill -9 "$1" 2>/dev/null
}

# A server an earlier run left: stop it, unless the run that started it is still going.
for f in "$SQUURL_SITE_PIDS"/*.pid; do
  [ -e "$f" ] || continue
  port=$(basename "$f" .pid)
  read -r pid owner < "$f"
  if [ -n "${pid:-}" ] && ours "$pid" "$port"; then
    if [ -n "${owner:-}" ] && ps -ww -o command= -p "$owner" 2>/dev/null | grep -q "e2e.sh"; then
      echo "site-test: another run in this checkout (pid $owner) is serving port $port; wait for it to end" >&2
      exit 1
    fi
    stop "$pid"
    echo "site-test: stopped the server an earlier run left on port $port (pid $pid)"
  fi
  rm -f "$f"
done

# A port still held now belongs to something this script did not start: name it and leave it running.
busy=$(node --input-type=module -e '
  import { createServer } from "node:net";
  import { fixturePort, sitePort } from "./tests/port.ts";
  for (const port of [sitePort(), fixturePort()]) {
    const free = await new Promise((done) => {
      const s = createServer().once("error", () => done(false));
      s.listen(port, "127.0.0.1", () => s.close(() => done(true)));
    });
    if (!free) console.log(port);
  }') || exit 1
for port in $busy; do
  echo "site-test: port $port is held by a process site-test did not start; it is left running:" >&2
  command -v lsof > /dev/null && lsof -nP -iTCP:"$port" -sTCP:LISTEN >&2
done
[ -z "$busy" ] || exit 1

runner=""
finish() {
  trap - INT TERM HUP
  if [ -n "$runner" ] && alive "$runner"; then
    # Playwright's own stop first (it ignores a second Ctrl+C that arrives at once), then a hard one.
    kill -INT "$runner" 2>/dev/null
    for _ in $(seq 150); do alive "$runner" || break; sleep 0.1; done
    alive "$runner" && kill -9 "$runner" 2>/dev/null
  fi
  for f in "$SQUURL_SITE_PIDS"/*.pid; do
    [ -e "$f" ] || continue
    read -r pid _ < "$f"
    [ -n "${pid:-}" ] && ours "$pid" "$(basename "$f" .pid)" && stop "$pid"
    rm -f "$f"
  done
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

# In the background, so that a signal reaches the trap at once rather than when Playwright ends.
playwright test "$@" &
runner=$!
wait "$runner"
code=$?
runner=""
exit "$code"
