import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeEach, describe, expect, it, onTestFinished } from "vitest";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const made: string[] = [];
const temp = (name: string) => {
  const d = mkdtempSync(join(tmpdir(), `squurl-${name}-`));
  made.push(d);
  return d;
};
afterAll(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

let slots = "";
beforeEach(() => {
  slots = temp("slots");
});
const env = () => ({ ...process.env, SQUURL_SLOT_DIR: slots, SQUURL_SLOTS: "1" });
const run = (args: string[], extra: Record<string, string> = {}) =>
  spawnSync(join(ROOT, "scripts/slot"), args, {
    env: { ...env(), ...extra },
    encoding: "utf8",
    timeout: 20000,
  });
// A slot held by this test process (alive), as another job would hold it.
const hold = () => {
  mkdirSync(join(slots, "slot-1"));
  writeFileSync(join(slots, "slot-1", "pid"), String(process.pid));
};

describe("scripts/slot", () => {
  it("runs the command in a free slot and passes its exit code on", () => {
    const r = run(["sh", "-c", "echo ran; exit 7"]);
    expect(r.status).toBe(7);
    expect(r.stdout).toBe("ran\n");
    expect(r.stderr).not.toContain("waiting");
    expect(readdirSync(slots)).toEqual([]);
  });

  it("says once that it waits when the slot is held, then runs when it is freed", async () => {
    hold();
    const child = spawn(join(ROOT, "scripts/slot"), ["echo", "ran"], { env: env() });
    let out = "";
    let err = "";
    child.stdout.on("data", (b) => {
      out += b;
    });
    child.stderr.on("data", (b) => {
      err += b;
    });
    const done = new Promise<number | null>((ok) => child.on("close", ok));
    for (let i = 0; i < 100 && !err.includes("waiting"); i++)
      await new Promise((ok) => setTimeout(ok, 50));
    expect(err).toBe("slot: waiting for a turn (1 of 1 slots in use)\n");
    expect(out).toBe("");
    rmSync(join(slots, "slot-1"), { recursive: true });
    expect(await done).toBe(0);
    expect(out).toBe("ran\n");
    expect(err).toContain("slot: waited ");
    expect(err.match(/waiting for a turn/g)).toHaveLength(1);
  });

  it("--try with the slot held exits 75 at once and does not run the command", () => {
    hold();
    const marker = join(slots, "ran");
    const r = run(["--try", "touch", marker]);
    expect(r.status).toBe(75);
    expect(r.stderr).toBe("slot: no free slot (1 of 1 in use)\n");
    expect(readdirSync(slots)).toEqual(["slot-1"]);
  });

  it("--try with a free slot runs the command and frees the slot", () => {
    const r = run(["--try", "sh", "-c", "echo ran; exit 3"]);
    expect(r.status).toBe(3);
    expect(r.stdout).toBe("ran\n");
    expect(readdirSync(slots)).toEqual([]);
  });

  it("frees the slot when stopped while it waits for one", async () => {
    hold();
    const child = spawn(join(ROOT, "scripts/slot"), ["echo", "ran"], { env: env() });
    const done = new Promise<number | null>((ok) => child.on("close", ok));
    await new Promise((ok) => setTimeout(ok, 500));
    child.kill("SIGINT");
    expect(await done).toBe(143);
    expect(readdirSync(slots)).toEqual(["slot-1"]); // the holder's, not ours
  });

  it("frees the slot when stopped while its command runs", async () => {
    // The command says when it runs, then waits longer than the guard: it can
    // only end by the signal. The slot folder appears before the command is
    // forked, so the folder is not the moment to signal.
    const started = join(temp("started"), "started");
    const child = spawn(
      join(ROOT, "scripts/slot"),
      ["sh", "-c", `echo up > "${started}"; exec sleep 120`],
      { env: env(), detached: true },
    );
    const done = new Promise<number | null>((ok) => child.on("close", ok));
    // Runs however the test ends, its 60 s guard included: nothing it started
    // is left running.
    let finished = false;
    onTestFinished(() => {
      finished = true;
      try {
        process.kill(-(child.pid as number), "SIGKILL");
      } catch {}
    });
    while (!finished && !existsSync(started)) await new Promise((ok) => setTimeout(ok, 50));
    expect(readdirSync(slots)).toEqual(["slot-1"]);
    // Control-C reaches the whole foreground group, not only the wrapper.
    process.kill(-(child.pid as number), "SIGINT");
    await done;
    expect(readdirSync(slots)).toEqual([]);
  }, 60_000);
});

// Skipped off macOS: bench.sh measures the Mac app and reads macOS sysctl names.
describe.skipIf(process.platform !== "darwin")("just bench window", () => {
  // Stand-ins first on PATH: sysctl reports an idle Mac, so the load rule does not answer first;
  // just records that it ran and fails, so nothing is ever built. Its own temporary folder.
  const bench = () => {
    const bin = temp("bin");
    const tmp = temp("tmp");
    writeFileSync(
      join(bin, "sysctl"),
      '#!/bin/sh\n[ "$2" = vm.loadavg ] && { echo "{ 0.10 0.10 0.10 }"; exit 0; }\nexec /usr/sbin/sysctl "$@"\n',
      { mode: 0o755 },
    );
    writeFileSync(join(bin, "just"), `#!/bin/sh\ntouch "${bin}/just-ran"\nexit 1\n`, {
      mode: 0o755,
    });
    const benchEnv = { ...env(), PATH: `${bin}:${process.env.PATH}`, TMPDIR: tmp };
    return { bin, tmp, benchEnv };
  };

  it("refuses with its sentence, before any prompt, when no slot is free", () => {
    hold();
    const { bin, tmp, benchEnv } = bench();
    const r = spawnSync("native/App/scripts/bench.sh", ["window"], {
      cwd: ROOT,
      env: benchEnv,
      input: "",
      encoding: "utf8",
      timeout: 20000,
    });
    expect(r.status).toBe(75);
    expect(r.stderr).toContain(
      "Other heavy jobs are running on this Mac, so the numbers would not count. Run just bench window again when they have ended.",
    );
    expect(r.stdout).toBe(""); // no prompt, no "building"
    expect(readdirSync(bin)).not.toContain("just-ran");
    expect(readdirSync(tmp)).toEqual([]);
  });

  it("frees the slot and leaves nothing when stopped at its prompt", async () => {
    const { bin, tmp, benchEnv } = bench();
    const child = spawn("native/App/scripts/bench.sh", ["window"], {
      cwd: ROOT,
      env: benchEnv,
      detached: true,
    });
    let out = "";
    child.stdout.on("data", (b) => {
      out += b;
    });
    const done = new Promise<number | null>((ok) => child.on("close", ok));
    for (let i = 0; i < 200 && !out.includes("Press Return"); i++)
      await new Promise((ok) => setTimeout(ok, 50));
    expect(out).toContain("The whole run takes about");
    expect(readdirSync(slots)).toEqual(["slot-1"]);
    process.kill(-(child.pid as number), "SIGINT");
    await done;
    expect(readdirSync(slots)).toEqual([]);
    expect(readdirSync(tmp)).toEqual([]);
    expect(readdirSync(bin)).not.toContain("just-ran");
  });
});
