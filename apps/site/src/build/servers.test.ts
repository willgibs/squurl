// scripts/e2e.sh, the Playwright step of `just site-test`: a run stopped part way leaves no server holding a port,
// a server an earlier run left is stopped and named, and nothing the script did not start is stopped. It lives
// here because Vitest reads apps/*/src. Playwright is a stand-in on PATH that starts scripts/serve.ts the way
// Playwright does (each server in a process group of its own) and then waits, or with STANDIN_EXIT set waits for
// its servers to answer and ends without stopping them, as a run that ends by itself leaves them to the script.
// A server that ends while the stand-in still waits ends the stand-in too, so that no wait here goes on for good.
import { type ChildProcess, spawn } from "node:child_process";
import { randomInt } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createConnection, createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const site = fileURLToPath(new URL("../..", import.meta.url));

const STANDIN = `#!/usr/bin/env node
const { spawn } = require("node:child_process");
const port = Number(process.env.SITE_PORT);
const ports = [port, port + 1];
for (const p of ports) {
  const server = spawn(process.execPath, ["scripts/serve.ts", process.env.STANDIN_DIST, "--port", String(p)], {
    detached: true,
    stdio: "ignore",
  });
  server.on("exit", (code) => {
    console.error("stand-in: the server on port " + p + " ended (" + code + ")");
    process.exit(1);
  });
  server.unref();
}
if (process.env.STANDIN_EXIT) {
  const answers = (p) => fetch("http://127.0.0.1:" + p + "/").then((r) => r.ok, () => false);
  const poll = async () => ((await Promise.all(ports.map(answers))).every(Boolean) ? process.exit(0) : setTimeout(poll, 50));
  poll();
} else setInterval(() => {}, 1000);
`;

let tmp = "";
let port = 0;
const started: ChildProcess[] = [];

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const until = async (what: () => boolean, ms = 10_000) => {
  for (const end = Date.now() + ms; !what(); ) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 50));
  }
};
const pidFile = (p: number) => join(tmp, "pids", `${p}.pid`);
const serverPid = (p: number) => Number(readFileSync(pidFile(p), "utf8").split(" ")[0]);
/** Its pid file is there and written: a file exists before anything is in it, and pid 0 is this process's group. */
const served = (p: number) => existsSync(pidFile(p)) && serverPid(p) > 0;
/** Whether something answers there. It connects, and so never takes the port from a server still starting. */
const listening = (p: number) =>
  new Promise<boolean>((done) => {
    const c = createConnection(p, "127.0.0.1")
      .once("connect", () => {
        c.destroy();
        done(true);
      })
      .once("error", () => done(false));
  });
/** Whether the port can be had, asked by taking it for a moment: only before anything here has started. */
const free = (p: number) =>
  new Promise<boolean>((done) => {
    const s = createServer().once("error", () => done(false));
    s.listen(p, "127.0.0.1", () => s.close(() => done(true)));
  });

/**
 * A port pair nothing holds, below the ports the system hands to whatever asks for any (from 49152 on macOS,
 * 32768 on Linux). One from that range can be given away again before the servers have started, which takes
 * longer the busier the machine is.
 */
async function freePorts(): Promise<number> {
  for (;;) {
    const p = 20_000 + randomInt(12_000);
    if ((await free(p)) && (await free(p + 1))) return p;
  }
}

/** One run of the script; `out` gathers its output, `exited` its exit code. */
function run(env: Record<string, string> = {}) {
  const child = spawn("bash", ["scripts/e2e.sh"], {
    cwd: site,
    detached: true,
    env: {
      ...process.env,
      PATH: `${join(tmp, "bin")}:${process.env.PATH}`,
      SITE_PORT: String(port),
      SQUURL_SITE_PIDS: join(tmp, "pids"),
      STANDIN_DIST: join(tmp, "dist"),
      ...env,
    },
  });
  started.push(child);
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  const exited = new Promise<number | null>((done) =>
    child.on("close", (code, signal) => done(code ?? (signal ? -1 : null))),
  );
  return { child, exited, out: () => out };
}

beforeEach(async () => {
  tmp = mkdtempSync(join(tmpdir(), "squurl-site-servers-"));
  mkdirSync(join(tmp, "dist"));
  mkdirSync(join(tmp, "bin"));
  writeFileSync(join(tmp, "dist/index.html"), "<!doctype html><title>t</title>");
  writeFileSync(join(tmp, "bin/playwright"), STANDIN);
  chmodSync(join(tmp, "bin/playwright"), 0o755);
  port = await freePorts();
});

afterEach(() => {
  for (const child of started.splice(0))
    if (child.pid && alive(child.pid)) process.kill(-child.pid, "SIGKILL");
  for (const p of [port, port + 1]) {
    if (served(p)) {
      const pid = serverPid(p);
      if (alive(pid)) process.kill(pid, "SIGKILL");
    }
  }
  rmSync(tmp, { recursive: true, force: true });
});

describe("site-test's servers", () => {
  it("are all stopped when a run is stopped part way, and the next run starts", async () => {
    const first = run();
    await until(() => served(port) && served(port + 1));
    const pids = [serverPid(port), serverPid(port + 1)];

    // A second run in the same checkout leaves the first one's servers alone.
    const second = run({ STANDIN_EXIT: "1" });
    expect(await second.exited).toBe(1);
    expect(second.out()).toContain(
      `another run in this checkout (pid ${first.child.pid}) is serving port`,
    );
    expect(pids.every(alive)).toBe(true);

    // Stopped as a gate stops it: a signal to the script alone.
    first.child.kill("SIGTERM");
    expect(await first.exited).toBe(143);
    expect(pids.some(alive)).toBe(false);
    expect(await listening(port)).toBe(false);
    expect(await listening(port + 1)).toBe(false);

    const again = run({ STANDIN_EXIT: "1" });
    expect(await again.exited, again.out()).toBe(0);
    expect(again.out()).not.toContain("site-test:");
    // The servers a run that ended by itself left are stopped too.
    expect(await listening(port)).toBe(false);
    expect(existsSync(pidFile(port))).toBe(false);
  });

  it("stop by themselves when the run is killed with no chance to clean up", async () => {
    const first = run();
    await until(() => served(port) && served(port + 1));
    const pids = [serverPid(port), serverPid(port + 1)];
    // The script and the stand-in, not the servers: they sit in process groups of their own.
    process.kill(-(first.child.pid ?? 0), "SIGKILL");
    await until(() => !pids.some(alive), 5_000);
    expect(await listening(port)).toBe(false);
  });

  it("stops a server an earlier run left, says so, and then runs", async () => {
    // A server with a pid file whose run has gone, which stopping itself did not cover.
    const left = spawn(
      process.execPath,
      ["scripts/serve.ts", join(tmp, "dist"), "--port", String(port)],
      {
        cwd: site,
        detached: true,
        stdio: "ignore",
      },
    );
    started.push(left);
    mkdirSync(join(tmp, "pids"));
    writeFileSync(pidFile(port), `${left.pid} 999999\n`);
    for (const end = Date.now() + 10_000; !(await listening(port)) && Date.now() < end; ) {
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(await listening(port)).toBe(true);

    const next = run({ STANDIN_EXIT: "1" });
    expect(await next.exited, next.out()).toBe(0);
    expect(next.out()).toContain(
      `stopped the server an earlier run left on port ${port} (pid ${left.pid})`,
    );
    expect(alive(left.pid ?? 0)).toBe(false);
  });

  it("never stops a process it did not start", async () => {
    // It drops whoever connects, so that closing it has nobody to wait for.
    const other: Server = createServer((c) => c.destroy());
    await new Promise<void>((done) => other.listen(port + 1, "127.0.0.1", done));
    // A pid file naming a process that is not one of its servers.
    mkdirSync(join(tmp, "pids"));
    writeFileSync(pidFile(port + 1), `${process.pid} 999999\n`);
    const next = run({ STANDIN_EXIT: "1" });
    expect(await next.exited).toBe(1);
    expect(next.out()).toContain(`port ${port + 1} is held by a process site-test did not start`);
    expect(await listening(port + 1)).toBe(true);
    await new Promise((done) => other.close(done));
  });
});
