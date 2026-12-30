# Sourced by smoke.sh. Every process a smoke run starts is a child of its own shell (smoke.sh's
# release app and watchdog, smoke-debug.sh's Debug copies), so `pgrep -P $$` names exactly what
# this run started: another session's copy of the app, even one started from the same path, is never
# counted and never stopped. (Not `jobs`: macOS's bash 3.2 lists none inside `$(...)` once EXIT,
# INT and TERM all have traps.) A leftover app has failed every later gate on the machine.
# Tested by scripts/smoke-processes.test.ts.

# Fails, naming each, if a copy of the app this run started is still running.
none_left_running() {
  local p command ok=0
  for p in $(pgrep -P $$); do
    case "$(ps -o stat= -p "$p" 2>/dev/null)" in "" | Z*) continue ;; esac
    command="$(ps -o command= -p "$p" 2>/dev/null)" || continue
    case "$command" in *.app/Contents/MacOS/*)
      echo "smoke: FAIL a copy of the app this run started is still running: $p $command"
      ok=1
      ;;
    esac
  done
  return "$ok"
}

# Stops every process this run started that still runs, children first (the watchdog's sleep).
stop_started() {
  local p
  for p in $(pgrep -P $$); do
    pkill -9 -P "$p" 2>/dev/null || true
    kill -9 "$p" 2>/dev/null || true
  done
}

# However the run ends (done, failed under `set -e`, interrupted), what it started stops.
trap stop_started EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP
