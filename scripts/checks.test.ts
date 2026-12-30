// The map from changed files to checks, and the reading of a run on GitHub's Macs.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { awaited, CHECKS, checksFor, inputsOf, LANDING, NIGHTLY, rule } from "./checks.ts";
import { called, checkOf, type Job, jobsFor, results, testedCommit } from "./checks-github.ts";
import { type Answer, asked, type Commit, line, standing } from "./main-checks.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
// A hook's git variables would point at another repository.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
const tracked = (...paths: string[]) =>
  execFileSync("git", ["ls-files", "-z", ...paths], { cwd: ROOT, env, maxBuffer: 2 ** 26 })
    .toString()
    .split("\0")
    .filter(Boolean);

const BROWSER = ["ui-test", "ui-snap", "site-test", "extension-real"] as const;

describe("the checks a change needs", () => {
  it.each([
    // what changed, its files, on main after the landing, at night
    ["words", ["README.md", "docs/architecture.md", "native/CLAUDE.md"], [], []],
    ["a page the servers are held to", ["docs/protocols/mcp.md"], ["swift"], []],
    ["unit tests", ["packages/ui/src/modal.test.ts", "scripts/icons.test.ts"], [], []],
    ["a unit test Linux skips", ["scripts/release/install.sh.in"], [], ["test-scripts"]],
    ["a Swift test", ["native/Tests/SquurlCoreTests/ColorTests.swift"], ["swift"], []],
    [
      "the Swift core",
      ["native/Sources/SquurlCore/Core.swift"],
      ["swift", "smoke", "real"],
      ["extension-real"],
    ],
    ["the smoke script", ["native/App/scripts/smoke-debug.sh"], ["smoke"], []],
    ["the contract", ["packages/api/src/index.ts"], [...LANDING], [...BROWSER]],
    ["a conformance scenario", ["packages/api/conformance/scenarios/a.json"], ["swift"], []],
    ["the bridge's end in the page", ["apps/mac-ui/src/hosts.ts"], ["smoke", "real"], []],
    ["a walk on the real core", ["apps/mac-ui/real/details.walk.ts"], ["real"], []],
    [
      "how the walks start it",
      ["packages/api/conformance/adapters/stdio.ts"],
      ["swift", "real"],
      [],
    ],
    [
      "what the interface asks of the core",
      ["packages/data/src/query.ts", "packages/app/src/shell/Shell.tsx"],
      ["smoke", "real"],
      ["ui-test", "ui-snap", "site-test"],
    ],
    [
      "the wall, which draws what the core sends",
      ["packages/app/src/grid/controller.ts"],
      ["smoke", "real"],
      ["ui-test", "ui-snap", "site-test"],
    ],
    ["a unit test of the wall", ["packages/app/src/grid/controller.test.ts"], [], []],
    [
      "the board, which smoke types on",
      ["packages/canvas/src/view.ts"],
      ["smoke"],
      ["ui-test", "ui-snap", "site-test"],
    ],
    ["a unit test of the board", ["packages/canvas/src/view.test.ts"], [], []],
    [
      "how the interface looks",
      ["packages/app/src/shell/shell.css", "packages/ui/src/index.tsx"],
      [],
      ["ui-test", "ui-snap", "site-test"],
    ],
    ["a story", ["packages/ui/src/Button.stories.tsx"], [], ["ui-test", "ui-snap"]],
    ["one picture", ["apps/workbench/baselines/a--light--full.png"], [], ["ui-snap"]],
    ["an interaction test", ["apps/workbench/tests/interaction/grid.spec.ts"], [], ["ui-test"]],
    ["the site", ["apps/site/src/site.css"], [], ["site-test"]],
    ["the extension", ["apps/extension/src/background.ts"], [], ["extension-real"]],
    ["the lockfile", ["pnpm-lock.yaml"], ["smoke", "real"], [...BROWSER]],
    ["the recipes", ["justfile"], [...LANDING], [...NIGHTLY]],
    ["the jobs themselves", [".github/workflows/checks.yml"], ["smoke", "real"], []],
    ["a file no rule names", ["new-folder/thing.bin"], [...LANDING], [...NIGHTLY]],
    ["a package that is gone", ["packages/gone/src/index.ts"], [], []],
    ["nothing", [], [], []],
  ])("%s", (_, paths, landing, main) => {
    expect(checksFor(paths, LANDING)).toEqual(landing);
    expect(checksFor(paths, NIGHTLY)).toEqual(main);
  });

  it.each([
    ["native code", ["native/Sources/SquurlCore/Thing.swift"], ["smoke", "real"]],
    ["a test of it alone", ["native/Tests/SquurlCoreTests/ThingTests.swift"], []],
    ["the library's schema", ["native/Sources/SquurlStore/Schema+Things.swift"], [...LANDING]],
    ["who may ask", ["native/Sources/SquurlIPC/Service/Grants.swift"], [...LANDING]],
    ["the contract", ["packages/api/src/index.ts"], [...LANDING]],
    ["a file no rule names", ["new-folder/thing.bin"], [...LANDING]],
  ])("a landing of %s waits for the whole Swift suite only where it must", (_, paths, before) => {
    expect(awaited(paths)).toEqual(before);
  });

  it("names every tracked file, so a new folder gets a rule rather than every check", () => {
    expect(tracked().filter((path) => rule(path) === undefined)).toEqual([]);
  });

  it("counts every file the Swift tests read outside native/ as theirs", () => {
    const read = tracked("native/Tests")
      .filter((path) => path.endsWith(".swift"))
      .flatMap((path) => [
        ...readFileSync(`${ROOT}${path}`, "utf8").matchAll(
          /"(?:\.\.\/)*((?:apps|brand|docs|packages|scripts)\/[^"]+)"/g,
        ),
      ])
      .map((m) => m[1] ?? "")
      .filter((path) => existsSync(`${ROOT}${path}`))
      .map((path) => tracked(path)[0] ?? path); // a folder: any file in it
    expect(read.length).toBeGreaterThan(5);
    expect(inputsOf("swift", read)).toEqual(read);
  });

  it("tells which changed files a check reads; an unknown check reads them all", () => {
    const paths = ["README.md", "native/Package.swift", "apps/site/src/site.css"];
    expect(inputsOf("swift", paths)).toEqual(["native/Package.swift"]);
    expect(inputsOf("ui-snap", paths)).toEqual([]);
    expect(inputsOf("a check of tomorrow", paths)).toEqual(paths);
  });
});

describe("the jobs on GitHub's Macs", () => {
  it("run every check asked for and no other", () => {
    for (const check of CHECKS) {
      const held = jobsFor([check]).flatMap((job) => job.checks);
      expect(new Set(held.map(checkOf))).toEqual(new Set([check]));
    }
    expect(jobsFor([])).toEqual([]);
  });

  it("each have a step for what they may hold, which runs just that", () => {
    const workflow = readFileSync(`${ROOT}.github/workflows/checks.yml`, "utf8");
    for (const held of jobsFor(CHECKS).flatMap((job) => job.checks)) {
      const [, step = ""] = workflow.split(`      - name: just ${held}\n`);
      const [own = ""] = step.split("\n      - ");
      expect(own).toContain(`contains(matrix.job.checks, '${held}')`);
      expect(own).toMatch(new RegExp(`^ {8}run: (\\.github/watch\\.sh )?just ${held}$`, "m"));
    }
  });

  it("keep the name the build cache goes by, and are called by what they were asked for", () => {
    const workflow = readFileSync(`${ROOT}.github/workflows/checks.yml`, "utf8");
    for (const native of ["swift", "smoke"]) expect(workflow).toContain(`job.name == '${native}'`);
    for (const asked of [["smoke"], ["real"], ["smoke", "real"]])
      expect(jobsFor(asked)).toEqual([{ on: "macos-26", name: "smoke", checks: asked }]);
    expect(workflow).toMatch(/^ {4}name: \$\{\{ join\(matrix\.job\.checks, ' \+ '\) \}\}$/m);
    expect(called(["smoke", "real"])).toBe("smoke + real");
  });

  it("run the interaction tests whole, in every engine they are written for", () => {
    const read = (path: string) => readFileSync(`${ROOT}${path}`, "utf8");
    const config = read("apps/workbench/playwright.config.ts");
    const engines = [...config.matchAll(/name: "interaction-(\w+)"/g)].map((m) => m[1] ?? "");
    const jobs = jobsFor(["ui-test"]);
    const parts = jobs.flatMap((job) => job.checks).map((held) => held.split(" ").slice(1));
    expect(new Set(parts.map(([engine]) => engine))).toEqual(new Set(engines));
    for (const engine of engines) {
      const of = parts.filter(([it]) => it === engine).map(([, part]) => part);
      const shares = of.filter((part) => part?.includes("/"));
      // Undivided, or every share of as many as there are.
      if (of.includes(undefined)) expect(shares).toEqual([]);
      else expect(shares).toEqual(shares.map((_, i) => `${i + 1}/${shares.length}`));
    }
    // What an engine leaves out on Linux (the config's @mac) runs in it on a Mac.
    for (const { on, checks } of jobs.filter((job) => job.on !== "macos-26")) {
      expect(on).toBe("ubuntu-latest");
      const macs = jobs.filter((job) => job.on === "macos-26").flatMap((job) => job.checks);
      const whole = checks.map((held) => held.replace(/ \d\/\d$/, ""));
      expect(macs).toEqual(expect.arrayContaining(whole.map((held) => `${held} mac`)));
    }
  });
});

describe("a run read back", () => {
  const step = (name: string, conclusion: string | null) => ({
    name,
    status: conclusion ? "completed" : "in_progress",
    conclusion,
  });
  const job = (name: string, over: Partial<Job> = {}): Job => ({
    name,
    status: "completed",
    conclusion: "success",
    run_attempt: 1,
    runner_id: 7,
    html_url: "url",
    steps: name.split(" + ").map((check) => step(`just ${check}`, "success")),
    ...over,
  });
  /** What GitHub reports of a job it gave no machine for a quarter of an hour. */
  const neverStarted = { conclusion: "cancelled", runner_id: 0, steps: [] };
  const queued = { status: "queued", conclusion: null, runner_id: null, steps: [] };
  const states = (...jobs: Job[]) =>
    Object.fromEntries(results(jobs).map((r) => [r.check, r.state]));

  it("passes a check whose step passed, also beside one that failed in the same job", () => {
    const steps = [step("just ui-snap", "failure"), step("just site-test", "success")];
    expect(states(job("ui-snap + site-test", { conclusion: "failure", steps }))).toEqual({
      "ui-snap": "failed",
      "site-test": "passed",
    });
  });

  it("tells the walks' answer beside smoke's, whichever of the two is red", () => {
    const steps = [step("just smoke", "failure"), step("just real", "success")];
    expect(states(job("smoke + real", { conclusion: "failure", steps }))).toEqual({
      smoke: "failed",
      real: "passed",
    });
    expect(states(job("smoke + real", neverStarted))).toEqual({
      smoke: "not-run",
      real: "not-run",
    });
    expect(states(job("smoke"))).toEqual({ smoke: "passed" });
  });

  it("says not run, never passed, of a job that got no machine", () => {
    const [result] = results([job("smoke", neverStarted)]);
    expect(result).toEqual({
      check: "smoke",
      state: "not-run",
      detail: "it never got a machine: url",
    });
  });

  it("says running or waiting while it has no answer", () => {
    const open = { status: "in_progress", conclusion: null };
    expect(states(job("ui-snap", { ...open, steps: [step("just ui-snap", null)] }))).toEqual({
      "ui-snap": "running",
    });
    expect(states(job("ui-snap", queued))).toEqual({ "ui-snap": "waiting" });
  });

  describe("of a check in parts", () => {
    // The second Mac holds two parts.
    const [half, more] = ["ui-test webkit 1/2", "ui-test webkit 2/2"];
    const [linux, other] = ["ui-test chromium 1/2", "ui-test chromium 2/2"];
    const both = `${more} + ui-test chromium mac`;
    const broke = (name: string) =>
      job(name, { conclusion: "failure", steps: [step(`just ${name}`, "failure")] });

    it("has these jobs", () => {
      expect(jobsFor(["ui-test"]).map((it) => it.name)).toEqual([half, both, linux, other]);
    });

    it("passes only when every part has", () => {
      const rest = [job(half), job(both), job(other)];
      expect(states(...rest, job(linux))).toEqual({ "ui-test": "passed" });
      expect(states(...rest, job(linux, neverStarted))).toEqual({ "ui-test": "not-run" });
      expect(states(...rest, job(linux, queued))).toEqual({ "ui-test": "waiting" });
      expect(states(...rest, broke(linux))).toEqual({ "ui-test": "failed" });
      expect(states(broke(half), job(both), job(other), job(linux, queued))).toEqual({
        "ui-test": "failed",
      });
    });

    it("fails when one of two parts in a job does", () => {
      const steps = [step(`just ${more}`, "success"), step("just ui-test chromium mac", "failure")];
      const [red] = results([job(half), job(both, { steps }), job(linux), job(other)]);
      expect(red).toMatchObject({ state: "failed", detail: "in ui-test chromium mac: url" });
    });

    it("is not run when the run had no job for a part", () => {
      expect(results([job(half), job(both), job(other)])).toEqual([
        { check: "ui-test", state: "not-run", detail: `the run had no job for ${linux}` },
      ]);
    });

    it("says which part, and every part that failed", () => {
      const [lost] = results([job(half, neverStarted), job(both), job(linux), job(other)]);
      expect(lost?.detail).toBe(`it never got a machine, in ${half}: url`);
      const [red] = results([broke(half), job(both), broke(linux), job(other)]);
      expect(red?.detail).toBe(`in ${half}: url; in ${linux}: url`);
    });

    it("lets one part be started again beside the others' passes, and no failure be undone", () => {
      const rest = [job(half), job(both), job(other)];
      const again = job(linux, { run_attempt: 2 });
      expect(states(...rest, job(linux, neverStarted), again)).toEqual({ "ui-test": "passed" });
      expect(states(...rest, broke(linux), again)).toEqual({ "ui-test": "failed" });
    });

    it("reads a run that held all of it in one job", () => {
      expect(states(job("ui-test"))).toEqual({ "ui-test": "passed" });
    });
  });

  it("says not run when the set-up failed or the step was cancelled", () => {
    const setUp = [step("Install", "failure"), step("just smoke", "skipped")];
    expect(results([job("smoke", { conclusion: "failure", steps: setUp })])[0]?.detail).toContain(
      'the job stopped at "Install"',
    );
    const cancelled = { conclusion: "cancelled", steps: [step("just smoke", "cancelled")] };
    expect(states(job("smoke", cancelled))).toEqual({ smoke: "not-run" });
  });

  it("lets a job that never ran be started again, but no failure be undone by a second try", () => {
    const again = { run_attempt: 2 };
    expect(states(job("smoke", neverStarted), job("smoke", again))).toEqual({ smoke: "passed" });
    const failed = { conclusion: "failure", steps: [step("just smoke", "failure")] };
    expect(states(job("smoke", failed), job("smoke", again))).toEqual({ smoke: "failed" });
  });

  it("belongs to the commit a run started by hand was given, not to its branch's newest", () => {
    const run = {
      id: 1,
      event: "workflow_dispatch",
      head_sha: "b".repeat(40),
      display_title: "",
      head_commit: null,
    };
    const named = `checks on ${"a".repeat(40)}`;
    expect(testedCommit({ ...run, display_title: named })).toBe("a".repeat(40));
    expect(testedCommit({ ...run, display_title: "checks" })).toBe("b".repeat(40));
    // A pull request's title is its author's to choose.
    expect(testedCommit({ ...run, event: "pull_request", display_title: named })).toBe(
      run.head_sha,
    );
  });

  it("says nothing of a check the run was not asked for", () => {
    expect(states(job("ui-snap"), job("plan"), job("result"))).toEqual({ "ui-snap": "passed" });
  });
});

describe("how a check stands on main", () => {
  // Newest first. What each landing changed: d words, c a picture, b the grid, a the start.
  const commit = (sha: string): Commit => ({ sha, tree: `tree-${sha}`, subject: `landing ${sha}` });
  const [d, c, b, a] = ["d", "c", "b", "a"].map(commit) as [Commit, Commit, Commit, Commit];
  const main = [d, c, b, a];
  const files: Record<string, string> = {
    d: "README.md",
    c: "apps/workbench/baselines/x.png",
    b: "packages/ui/src/index.tsx",
    a: "package.json",
  };
  const changed = (from: Commit, to: Commit) =>
    main.slice(main.indexOf(to), main.indexOf(from)).map((it) => files[it.sha] ?? "");
  const answer = (on: Commit, state: string): Answer => ({
    tree: on.tree,
    check: "ui-snap",
    state,
    source: "run 1",
  });
  const at = (...answers: Answer[]) => standing("ui-snap", main, answers, changed);

  it("holds a pass while nothing the check reads has changed", () => {
    expect(at(answer(c, "pass"))).toMatchObject({ state: "passed", passed: c });
  });

  it("is due over every landing since the last pass that it reads", () => {
    expect(at(answer(a, "pass"))).toMatchObject({ state: "due", passed: a, covers: [c, b] });
    expect(at()).toMatchObject({ state: "due" });
  });

  it("is red from a failure on, and names the landings it covers", () => {
    const red = at(answer(a, "pass"), answer(c, "fail"));
    expect(red).toMatchObject({ state: "red", again: false, covers: [c, b] });
    expect(line(red)).toContain("landing b");
  });

  it("stays red when the same files pass a second time", () => {
    expect(at(answer(c, "fail"), answer(c, "pass")).state).toBe("red");
    expect(at(answer(c, "fail"), answer(d, "pass")).state).toBe("red");
  });

  it("runs again once something it reads has landed since, and is red until it passes", () => {
    expect(at(answer(a, "pass"), answer(b, "fail"))).toMatchObject({ state: "red", again: true });
    expect(at(answer(b, "fail"), answer(c, "pass")).state).toBe("passed");
  });

  it("is green after the change is reverted to files that passed", () => {
    // b broke it; c is b taken back, so nothing differs between a and d but words.
    const reverted = (from: Commit, to: Commit) =>
      from === a && to === d ? ["README.md"] : changed(from, to);
    const answers = [answer(a, "pass"), answer(b, "fail")];
    expect(standing("ui-snap", main, answers, reverted)).toMatchObject({
      state: "passed",
      passed: a,
    });
  });

  it("forgets a failure that was the machine's, once someone has said so", () => {
    const excused = [answer(c, "fail"), answer(c, "excused")];
    expect(at(...excused).state).toBe("due");
    expect(at(...excused, answer(c, "pass")).state).toBe("passed");
  });
});

describe("a question to GitHub", () => {
  /** Fails as often as told, then answers; `waited` holds the pauses taken. */
  const failing = (times: number) => {
    const waited: number[] = [];
    let left = times;
    const ask = () => {
      if (left-- > 0) throw new Error("gh: Not Found (HTTP 404)");
      return "the jobs";
    };
    return { waited, ask: () => asked(ask, [2, 5], (seconds) => waited.push(seconds)) };
  };

  it("is asked again when a run just listed is not found", () => {
    const github = failing(2);
    expect(github.ask()).toBe("the jobs");
    expect(github.waited).toEqual([2, 5]);
  });

  it("is not answered by leaving the run out", () => {
    const github = failing(3);
    expect(github.ask).toThrow("Not Found");
    expect(github.waited).toEqual([2, 5]);
  });

  it("waits for nothing when it is answered at once", () => {
    const github = failing(0);
    expect(github.ask()).toBe("the jobs");
    expect(github.waited).toEqual([]);
  });
});
