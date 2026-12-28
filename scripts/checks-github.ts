// How the checks of scripts/checks.ts run on GitHub's machines (.github/workflows/checks.yml), and how a
// run is read back. Both halves are here because they agree on names: a job is named after the
// checks it holds ("ui-snap + site-test") and runs each in a step named
// `just <check>`. A check too long for one machine is held in parts, each its recipe with a word more
// ("ui-test webkit 1/2"), and is read back as one: only all of its parts together are a pass.
//
//   <checks, one per line> | node scripts/checks-github.ts jobs
//     the jobs as JSON, for the workflow's matrix
//   gh api "repos/{owner}/{repo}/actions/runs/<id>/jobs?filter=all&per_page=100" | node scripts/checks-github.ts results
//     one line per check the run was asked for: "<check> <state> <why, and where>"
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CHECKS, type Check } from "./checks.ts";

/** A whole check, or one part of it. */
type Held = Check | `${Check} ${string}`;
interface Machine {
  /** The macOS the baselines are drawn on, or Linux, which GitHub has at once and in plenty. */
  on: "macos-26" | "ubuntu-latest";
  holds: readonly Held[];
  /** What checks.yml knows the machine by, whichever of its checks it runs: its build cache too. */
  name?: string;
}

/**
 * Which checks share a machine. A landing waits for the first two machines, side by side; the walks on
 * the real core need the debug `squurl` that smoke has built. The rest run at night,
 * where few and long is better than many and short: each job on a Mac has to win one (at most five at
 * once, and at times none for a quarter of an hour) and spends its first minutes setting up.
 *
 * The interaction tests need a Mac for WebKit, which the app is, and two of them, since one of those
 * Macs can take a third longer than the next. Chromium stands for the site's visitors, who are on
 * every system; whole, it takes one Linux machine longer than its 45 minutes.
 */
const MACHINES: readonly Machine[] = [
  { on: "macos-26", holds: ["swift"] },
  { on: "macos-26", holds: ["smoke", "real"], name: "smoke" },
  { on: "macos-26", holds: ["ui-test webkit 1/2"] },
  { on: "macos-26", holds: ["ui-test webkit 2/2", "ui-test chromium mac"] },
  { on: "ubuntu-latest", holds: ["ui-test chromium 1/2"] },
  { on: "ubuntu-latest", holds: ["ui-test chromium 2/2"] },
  { on: "macos-26", holds: ["ui-snap", "site-test", "extension-real", "test-scripts"] },
];

export const checkOf = (held: string): string => held.split(" ")[0] ?? "";
/** The parts a check is run in; none for one that is run whole. */
const partsOf = (check: Check): Held[] =>
  MACHINES.flatMap((m) => m.holds).filter((held) => held !== check && checkOf(held) === check);

export interface MatrixJob {
  /** The machine's, or made of its checks. The job itself is always called by its checks (`called`). */
  name: string;
  on: Machine["on"];
  /** What each step runs: `just <this>`. */
  checks: Held[];
}

export function jobsFor(needed: readonly string[]): MatrixJob[] {
  return MACHINES.map(({ on, holds, name }) => ({
    on,
    name,
    checks: holds.filter((held) => needed.includes(checkOf(held))),
  }))
    .filter(({ checks }) => checks.length > 0)
    .map(({ on, name, checks }) => ({ name: name ?? called(checks), on, checks }));
}

/** The name a job has on GitHub, by which its run is read back: what it was asked for. */
export const called = (checks: readonly Held[]): string => checks.join(" + ");

/** What GitHub's API says of a run of checks.yml; only what is read here. */
export interface Run {
  id: number;
  event: string;
  head_sha: string;
  display_title: string;
  /** Null when GitHub no longer has the commit. */
  head_commit: { tree_id: string } | null;
}

/** The commit a run tested. One started by hand says so in its name, which nothing else sets. */
export function testedCommit(run: Run): string {
  const named = /^checks on ([0-9a-f]{40})$/.exec(run.display_title)?.[1];
  return (run.event === "workflow_dispatch" && named) || run.head_sha;
}

/** What GitHub's jobs API says of a job; only what is read here. */
export interface Job {
  name: string;
  status: string;
  conclusion: string | null;
  run_attempt: number;
  runner_id: number | null;
  html_url: string;
  steps: { name: string; status: string; conclusion: string | null }[];
}

/** `not-run` is every way to end without an answer: no machine, a cancelled run, a failed set-up. */
export type State = "passed" | "failed" | "not-run" | "running" | "waiting";
export interface Result {
  check: Check;
  state: State;
  detail: string;
}

function stateIn(job: Job, held: Held): { state: State; detail: string } {
  const step = job.steps.find((s) => s.name === `just ${held}`);
  // The step's own answer, whatever became of the job around it.
  if (step?.conclusion === "success") return { state: "passed", detail: "" };
  if (step?.conclusion === "failure") return { state: "failed", detail: "" };
  if (job.status !== "completed") {
    return job.status === "in_progress"
      ? { state: "running", detail: "" }
      : { state: "waiting", detail: "for a machine" };
  }
  if (!job.runner_id) return { state: "not-run", detail: "it never got a machine" };
  const broken = job.steps.find((s) => s.conclusion === "failure" && !s.name.startsWith("just "));
  if (broken) return { state: "not-run", detail: `the job stopped at "${broken.name}"` };
  return {
    state: "not-run",
    detail: `the job ended first (${job.conclusion ?? "no reason given"})`,
  };
}

/** What a run says of one thing its jobs may hold, and undefined when none was to hold it. */
function said(
  jobs: readonly Job[],
  held: Held,
): { state: State; why: string; url: string } | undefined {
  const attempts = jobs
    .filter((job) => job.name.split(" + ").includes(held))
    .sort((a, b) => b.run_attempt - a.run_attempt);
  const [newest] = attempts;
  if (!newest) return undefined;
  const job = attempts.find((it) => stateIn(it, held).state === "failed") ?? newest;
  const { state, detail } = stateIn(job, held);
  const again =
    job === newest ? "" : `on attempt ${job.run_attempt}, which a later one does not undo`;
  return { state, why: detail || again, url: job.html_url };
}

/** Of parts that differ, the first of these is the check's: a pass is what is left when all passed. */
const DECIDES: readonly State[] = ["failed", "running", "waiting", "not-run", "passed"];

/**
 * What a run says of each check it was asked for. A failure stands even when the job was started
 * again and then passed: the files are the same, so the second answer only says the test is
 * unreliable. A job that never ran may be started again, and then its newest attempt counts.
 */
export function results(jobs: readonly Job[]): Result[] {
  return CHECKS.flatMap((check) => {
    const whole = said(jobs, check);
    if (whole) {
      const { state, why, url } = whole;
      return [{ check, state, detail: [why, url].filter(Boolean).join(": ") }];
    }
    const parts = partsOf(check).map((part) => ({ part, it: said(jobs, part) }));
    if (!parts.some(({ it }) => it)) return [];
    const each = parts.map(({ part, it }) => ({
      state: it?.state ?? ("not-run" as const),
      detail: it
        ? `${it.why ? `${it.why}, ` : ""}in ${part}: ${it.url}`
        : `the run had no job for ${part}`,
    }));
    const state = DECIDES.find((s) => each.some((it) => it.state === s)) ?? "not-run";
    const detail = each.filter((it) => it.state === state).map((it) => it.detail);
    return [{ check, state, detail: detail.join("; ") }];
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2];
  const input = readFileSync(0, "utf8");
  if (mode === "jobs") {
    console.log(JSON.stringify(jobsFor(input.split(/\s+/))));
  } else if (mode === "results") {
    const { jobs } = JSON.parse(input) as { jobs: Job[] };
    for (const r of results(jobs)) console.log(`${r.check} ${r.state} ${r.detail}`);
  } else {
    console.error("usage: node scripts/checks-github.ts jobs|results < input");
    process.exit(2);
  }
}
