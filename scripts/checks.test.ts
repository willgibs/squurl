// The map from changed files to checks, and the reading of a run on GitHub's Macs.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CHECKS, checksFor, inputsOf, LANDING, NIGHTLY, rule } from "./checks.ts";
import { checkOf, type Job, jobsFor, results, testedCommit } from "./checks-github.ts";
import { type Answer, type Commit, line, standing } from "./main-checks.ts";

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
    // what changed, its files, before the landing, at night
    ["words", ["README.md", "docs/architecture.md", "native/CLAUDE.md"], [], []],
    ["a page the servers are held to", ["docs/protocols/mcp.md"], ["swift"], []],
    ["unit tests", ["packages/ui/src/modal.test.ts", "scripts/icons.test.ts"], [], []],
    ["a unit test Linux skips", ["scripts/release/install.sh.in"], [], ["test-scripts"]],
    ["a Swift test", ["native/Tests/SquurlCoreTests/ColorTests.swift"], ["swift"], []],
    [
      "the Swift core",
      ["native/Sources/SquurlCore/Core.swift"],
      ["swift", "smoke"],
      ["extension-real"],
    ],
    ["the smoke script", ["native/App/scripts/smoke-debug.sh"], ["smoke"], []],
    ["the contract", ["packages/api/src/index.ts"], ["swift", "smoke"], [...BROWSER]],
    ["a conformance scenario", ["packages/api/conformance/scenarios/a.json"], ["swift"], []],
    ["the bridge's end in the page", ["apps/mac-ui/src/hosts.ts"], ["smoke"], []],
    [
      "what the interface asks of the core",
      ["packages/data/src/query.ts", "packages/app/src/shell/Shell.tsx"],
      ["smoke"],
      ["ui-test", "ui-snap", "site-test"],
    ],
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
    ["the lockfile", ["pnpm-lock.yaml"], ["smoke"], [...BROWSER]],
    ["the recipes", ["justfile"], [...LANDING], [...NIGHTLY]],
    ["the jobs themselves", [".github/workflows/checks.yml"], ["smoke"], []],
    ["a file no rule names", ["new-folder/thing.bin"], [...LANDING], [...NIGHTLY]],
    ["a package that is gone", ["packages/gone/src/index.ts"], [], []],
    ["nothing", [], [], []],
  ])("%s", (_, paths, landing, main) => {
    expect(checksFor(paths, LANDING)).toEqual(landing);
    expect(checksFor(paths, NIGHTLY)).toEqual(main);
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

  it("run the interaction tests in every engine they are written for", () => {
    const config = readFileSync(`${ROOT}apps/workbench/playwright.config.ts`, "utf8");
    const engines = [...config.matchAll(/name: "interaction-(\w+)"/g)].map((m) => m[1]);
    expect(jobsFor(["ui-test"]).flatMap((job) => job.checks)).toEqual(
      engines.map((engine) => `ui-test ${engine}`),
    );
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
    const [webkit, chromium] = ["ui-test webkit", "ui-test chromium"];
    const broke = (name: string) =>
      job(name, { conclusion: "failure", steps: [step(`just ${name}`, "failure")] });

    it("passes only when every part has", () => {
      expect(states(job(webkit), job(chromium))).toEqual({ "ui-test": "passed" });
      expect(states(job(webkit), job(chromium, neverStarted))).toEqual({ "ui-test": "not-run" });
      expect(states(job(webkit), job(chromium, queued))).toEqual({ "ui-test": "waiting" });
      expect(states(job(webkit), broke(chromium))).toEqual({ "ui-test": "failed" });
      expect(states(broke(webkit), job(chromium, queued))).toEqual({ "ui-test": "failed" });
    });

    it("is not run when the run had a job for one part only", () => {
      expect(results([job(webkit)])).toEqual([
        { check: "ui-test", state: "not-run", detail: "the run had no job for ui-test chromium" },
      ]);
    });

    it("says which part, and every part that failed", () => {
      const [lost] = results([job(webkit), job(chromium, neverStarted)]);
      expect(lost?.detail).toBe("it never got a machine, in ui-test chromium: url");
      const [both] = results([broke(webkit), broke(chromium)]);
      expect(both?.detail).toBe("in ui-test webkit: url; in ui-test chromium: url");
    });

    it("lets one part be started again beside the other's pass, and no failure be undone", () => {
      const again = job(chromium, { run_attempt: 2 });
      expect(states(job(webkit), job(chromium, neverStarted), again)).toEqual({
        "ui-test": "passed",
      });
      expect(states(job(webkit), broke(chromium), again)).toEqual({ "ui-test": "failed" });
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
