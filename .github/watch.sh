#!/usr/bin/env bash
# Runs a long check on GitHub's Mac and ends it when it hangs:  .github/watch.sh just swift
#
# A check that hangs says nothing, and a job's limit ends it without a name. After ten quiet minutes this
# prints what is still running and where each thread of our own processes is, stops them and fails. (A run
# that passes is quiet for up to five: a slow test, an Xcode build, output that arrives in blocks.)
# For a machine of its own only: it stops processes by name.
set -uo pipefail
log="$RUNNER_TEMP/watched.log"
: > "$log"
# A line of 100,000 characters (a test named after its text) ends what `gh run view --log` shows of the
# run, so GitHub gets the start of a long line; the watched log keeps all of it.
shorten() {
  perl -ne 'BEGIN { $| = 1 }
    if (length > 2001) { # with its line end
      my $all = length() - 1;
      $_ = substr($_, 0, 2000);
      s/[\xC0-\xFF][\x80-\xBF]*\z//; # no half of a character
      $_ .= " [... $all bytes]\n";
    }
    print'
}
("$@" 2>&1 | tee "$log" | shorten) &
running=$!
ours='swiftpm-testing-helper|Squurl.app/Contents|native/.build/.*/squurl'
while kill -0 "$running" 2> /dev/null; do
  sleep 5
  [ $(($(date +%s) - $(stat -f %m "$log"))) -gt 600 ] || continue
  echo "No output for ten minutes from: $*. Still running:"
  ps -axo pid=,ppid=,stat=,etime=,command= | grep -E "$ours|swift-|xcodebuild|smoke|just" | grep -v grep | cut -c1-200
  for pid in $(pgrep -f "$ours"); do
    sample "$pid" 3 -file "$RUNNER_TEMP/sample.txt" > /dev/null 2>&1 && cat "$RUNNER_TEMP/sample.txt"
  done
  pkill -KILL -f "$ours|swift-package"
  exit 1
done
wait "$running"
