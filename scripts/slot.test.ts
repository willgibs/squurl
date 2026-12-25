import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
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
// Without the slot this run may hold (gate.sh runs `just verify` inside one): a held slot is
// reentrant, so the scripts under test would not take their own.
const env = () => {
  const { SQUURL_SLOT_HELD: _held, ...outer } = process.env;
  return { ...outer, SQUURL_SLOT_DIR: slots, SQUURL_SLOTS: "1" };
};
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
// Resolves once the slot says on stderr that it waits, however long a loaded machine takes to
// start it: by then its trap is set and it is in its wait loop.
const waiting = (child: ChildProcess) =>
  new Promise<void>((ok) => {
    let err = "";
    child.stderr?.on("data", (b) => {
      err += b;
      if (err.includes("waiting")) ok();
    });
  });

describe("scripts/slot", () => {
  it("runs the command in a free slot and passes its exit code on", () => {
    const r = run(["sh", "-c", "echo ran; exit 7"]);
    expect(r.status).toBe(7);
    expect(r.stdout).toBe("ran\n");
    expect(r.stderr).not.toContain("waiting");
    expect(readdirSync(slots)).toEqual([]);
  });

  it("tells its command that it holds a slot", () => {
    const r = run(["sh", "-c", 'echo "held=$SQUURL_SLOT_HELD"']);
    expect(r.stdout).toBe("held=1\n");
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
    await waiting(child);
    expect(err).toBe("slot: waiting for a turn (1 of 1 slots in use)\n");
    expect(out).toBe("");
    rmSync(join(slots, "slot-1"), { recursive: true });
    expect(await done).toBe(0);
    expect(out).toBe("ran\n");
    expect(err).toContain("slot: waited ");
    expect(err.match(/waiting for a turn/g)).toHaveLength(1);
  });

  it("gives a freed slot to whoever has waited longest, not to a newcomer", async () => {
    hold();
    const order = join(temp("order"), "order");
    const start = (name: string) => {
      const child = spawn(join(ROOT, "scripts/slot"), ["sh", "-c", `echo ${name} >> "${order}"`], {
        env: env(),
      });
      const done = new Promise<number | null>((ok) => child.on("close", ok));
      return { child, done };
    };
    const first = start("first");
    await waiting(first.child);
    // Tickets are ordered by the second they were taken in.
    await new Promise((ok) => setTimeout(ok, 1100));
    const second = start("second");
    await waiting(second.child);
    rmSync(join(slots, "slot-1"), { recursive: true });
    // The slot is free now, and this one comes to it before either of them looks again.
    const third = start("third");
    expect(await Promise.all([first.done, second.done, third.done])).toEqual([0, 0, 0]);
    expect(readFileSync(order, "utf8")).toBe("first\nsecond\nthird\n");
    expect(readdirSync(slots)).toEqual([]);
  }, 60_000);

  it("is not held up by the ticket of a waiter that was killed", () => {
    // A pid that has ended, and a live pid whose ticket nobody has touched for five minutes.
    const ended = spawnSync("true").pid;
    writeFileSync(join(slots, `wait-1000000000-${ended}`), "");
    const reused = join(slots, `wait-1000000001-${process.pid}`);
    writeFileSync(reused, "");
    const old = Date.now() / 1000 - 300;
    utimesSync(reused, old, old);
    const r = run(["echo", "ran"]);
    expect(r.stdout).toBe("ran\n");
    expect(r.stderr).toBe("");
    expect(readdirSync(slots)).toEqual([]);
  });

  it("refuses a command that cannot run before it waits for a turn", () => {
    hold();
    const script = join(temp("script"), "turn.sh");
    writeFileSync(script, "#!/bin/sh\necho ran\n", { mode: 0o644 });
    const locked = run([script]);
    expect([locked.status, locked.stdout]).toEqual([126, ""]);
    expect(locked.stderr).toBe(
      `slot: ${script} may not be executed (chmod +x, or run it with bash)\n`,
    );
    expect(run([`${script}.gone`]).status).toBe(127);
    // An option of ours that is none is no command either.
    expect(run(["--help"]).status).toBe(64);
    expect(readdirSync(slots)).toEqual(["slot-1"]);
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
    // Not a fixed pause: on a loaded machine the shell can still be starting after one. A SIGINT
    // before the trap kills it outright, and one that lands while bash waits on `mkdir -p` is
    // dropped (the child exited normally, so bash takes it as handled), and the slot waits on.
    await waiting(child);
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

// A bench wrapped in scripts/slot took a second slot for itself and starved another queue.
describe.skipIf(process.platform !== "darwin")("just bench and its slot", () => {
  // A stand-in pnpm records which slots are held when the bench starts its work, then fails,
  // so nothing is built. Two slots, so a second one could be taken rather than waited for.
  const seen = (wrapped: boolean) => {
    const bin = temp("bin");
    writeFileSync(join(bin, "pnpm"), `#!/bin/sh\nls "$SQUURL_SLOT_DIR" > "${bin}/seen"\nexit 1\n`, {
      mode: 0o755,
    });
    const bench = ["native/App/scripts/bench.sh", "clicks"];
    const [cmd, ...args] = wrapped ? ["scripts/slot", ...bench] : bench;
    const r = spawnSync(cmd as string, args, {
      cwd: ROOT,
      env: { ...env(), SQUURL_SLOTS: "2", PATH: `${bin}:${process.env.PATH}` },
      encoding: "utf8",
      timeout: 20000,
    });
    expect(r.status).toBe(1);
    expect(readdirSync(slots)).toEqual([]);
    return readFileSync(join(bin, "seen"), "utf8").trim().split("\n");
  };

  it("takes its own slot when run alone", () => {
    expect(seen(false)).toEqual(["slot-1"]);
  });

  it("takes no second slot under scripts/slot", () => {
    expect(seen(true)).toEqual(["slot-1"]);
  });
});
