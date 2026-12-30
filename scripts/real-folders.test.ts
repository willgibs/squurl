import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, test } from "vitest";

const guard = join(import.meta.dirname, "../native/App/scripts/real-folders.sh");
const homes: string[] = [];
afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

/** Runs `during` between the guard's two looks, in a home folder of its own. */
function run(during: string) {
  const home = mkdtempSync(join(tmpdir(), "real-folders-"));
  homes.push(home);
  for (const file of [
    "Pictures/Squurl/Library.squurllibrary/library.sqlite",
    "Library/Application Support/Squurl/preferences.json",
    "Library/Application Support/Google/Chrome/NativeMessagingHosts/other.json",
    "Library/Application Support/Google/Chrome/NativeMessagingHosts/com.squurl.host.json",
  ]) {
    mkdirSync(dirname(join(home, file)), { recursive: true });
    writeFileSync(join(home, file), "before");
  }
  const script = `set -euo pipefail; source "${guard}"; support="$HOME/Library/Application Support"; ${during}; real_folders_same trial`;
  return spawnSync("bash", ["-c", script], {
    encoding: "utf8",
    env: { ...process.env, HOME: home },
  });
}

// `stat -f` and `getconf DARWIN_USER_TEMP_DIR` are a Mac's.
const onMac = test.runIf(process.platform === "darwin");

onMac(
  "a run that leaves the real folders alone passes, whatever other apps do in a browser's",
  () => {
    const { status, stdout } = run(
      'echo after > "$support/Google/Chrome/NativeMessagingHosts/other.json"',
    );
    expect(status).toBe(0);
    expect(stdout).toContain("trial: the real Squurl, library and browser folders are unchanged");
  },
);

onMac("each change is told of, and fails the run", () => {
  for (const [during, named] of [
    [
      'echo longer > "$HOME/Pictures/Squurl/Library.squurllibrary/library.sqlite"',
      "library.sqlite",
    ],
    ['touch "$support/Squurl/new"', "Squurl/new"],
    ['rm "$support/Squurl/preferences.json"', "preferences.json"],
    ['mkdir "$support/Squurl Debug"', "Squurl Debug"],
    [
      'echo longer > "$support/Google/Chrome/NativeMessagingHosts/com.squurl.host.json"',
      "com.squurl.host",
    ],
    ['mkdir -p "$support/Google/Chrome Canary/NativeMessagingHosts"', "Chrome Canary"],
  ] as const) {
    const { status, stderr } = run(during);
    expect(status, during).toBe(1);
    expect(stderr, during).toContain("trial: FAIL");
    expect(stderr, during).toContain(named);
  }
});
