import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, expect, it } from "vitest";

// smoke.sh's own process rules, on a stand-in app (a script inside an `.app` bundle that waits
// $1 seconds in short sleeps, so nothing outlives it by more than one), so they are proved without
// building or launching Squurl. Not a copy of /bin/sleep: macOS kills a moved system binary.
const HELPER = fileURLToPath(new URL("../native/App/scripts/smoke-processes.sh", import.meta.url));
const dir = realpathSync(mkdtempSync(join(tmpdir(), "squurl-smoke-processes-")));
const app = join(dir, "Squurl.app/Contents/MacOS/Squurl");
mkdirSync(join(dir, "Squurl.app/Contents/MacOS"), { recursive: true });
writeFileSync(
  app,
  "#!/bin/sh\ni=0\nwhile [ $i -lt $(($1 * 10)) ]; do sleep 0.1; i=$((i + 1)); done\n",
);
chmodSync(app, 0o755);
const others: ChildProcess[] = [];
afterAll(() => {
  for (const o of others) o.kill("SIGKILL");
  rmSync(dir, { recursive: true, force: true });
});

/** Runs `body` in bash with the helper sourced and `$app` set, as smoke.sh runs. */
function run(body: string) {
  return spawnSync(
    "bash",
    ["-c", `set -euo pipefail; app="$1"; source "$2"; ${body}`, "-", app, HELPER],
    {
      encoding: "utf8",
      timeout: 20_000,
    },
  );
}

function running(pid: number): boolean {
  const r = spawnSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" });
  return r.status === 0 && !r.stdout.trim().startsWith("Z");
}

async function gone(pid: number): Promise<boolean> {
  for (let i = 0; i < 40 && running(pid); i++) await new Promise((r) => setTimeout(r, 50));
  return !running(pid);
}

it("fails, naming it, when a copy the run started is still running, and stops it on exit", async () => {
  const r = run(`
    "$app" 30 & left=$!
    "$app" 30 & quit=$!; kill -9 "$quit"; wait "$quit" || true
    echo "left $left quit $quit"
    s=0; none_left_running || s=$?; echo "status $s"`);
  const [, left, quit] = /left (\d+) quit (\d+)/.exec(r.stdout) ?? [];
  expect(r.stdout).toContain("status 1");
  expect(r.stdout).toContain(
    `smoke: FAIL a copy of the app this run started is still running: ${left} /bin/sh ${app} 30`,
  );
  expect(r.stdout).not.toContain(`running: ${quit} `);
  expect(await gone(Number(left))).toBe(true);
});

it("passes when every copy it started has ended, whatever another session is running", async () => {
  // Another session's copy of the same app, from the same path: not this run's, so neither counted
  // nor stopped.
  const other = spawn(app, ["30"], { stdio: "ignore" });
  others.push(other);
  const r = run(`
    "$app" 30 & quit=$!; kill -9 "$quit"; wait "$quit" || true
    s=0; none_left_running || s=$?; echo "status $s"`);
  expect(r.stdout.trim()).toBe("status 0");
  expect(running(other.pid as number)).toBe(true);
});

it("stops what it started when the run fails part way", async () => {
  const r = run(`"$app" 30 & echo "started $!"; false; echo "not reached"`);
  expect(r.status).toBe(1);
  expect(r.stdout).not.toContain("not reached");
  const pid = Number(/started (\d+)/.exec(r.stdout)?.[1]);
  expect(await gone(pid)).toBe(true);
});
