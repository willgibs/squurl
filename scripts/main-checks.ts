// How each check stands on main, from every answer known for the files main has now: the runs on GitHub's
// Macs, a pull request's among them, and any list of answers made elsewhere.
//
//   node scripts/main-checks.ts [--also <file>]
//     one line per check: "<check> passed|due|red <why>", a red one naming the landings it covers
//   node scripts/main-checks.ts due landing | due nightly
//     of those checks (`LANDING` and `NIGHTLY` in checks.ts) the ones to run now: they read something
//     that changed since they last passed
//
// The file named by --also holds one answer per line, "<tree> <check> pass|fail <anything>": a pass on
// a person's Mac counts the same. "<tree> <check> excused <why>" takes back a failure that was the
// machine's own.
//
// A failure is not undone by running the same files again. It ends when something the check reads
// has changed and it passes, or when the change is reverted to files it has passed on.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CHECKS, type Check, inputsOf, LANDING, NIGHTLY } from "./checks.ts";
import { type Job, type Run, results, testedCommit } from "./checks-github.ts";

export interface Commit {
  sha: string;
  tree: string;
  subject: string;
}
export interface Answer {
  tree: string;
  check: string;
  state: string;
  source: string;
}
export interface Standing {
  check: Check;
  state: "passed" | "due" | "red";
  /** Red, and something the check reads has changed since: it runs again. */
  again: boolean;
  /** The newest commit it passed on. */
  passed?: Commit | undefined;
  failed?: { commit: Commit; source: string };
  /** The landings the answer covers, newest first: what the check reads and has not passed with. */
  covers: Commit[];
}

/**
 * How one check stands at the newest of `commits` (newest first). `changed` gives the paths that
 * differ between two commits.
 */
export function standing(
  check: Check,
  commits: readonly Commit[],
  answers: readonly Answer[],
  changed: (from: Commit, to: Commit) => readonly string[],
): Standing {
  const [head] = commits;
  if (!head) throw new Error("no commits");
  const of = (commit: Commit, state: string) =>
    answers.find((a) => a.check === check && a.tree === commit.tree && a.state === state);
  const failedOn = (c: Commit) => (of(c, "excused") ? undefined : of(c, "fail"));
  const passedOn = (c: Commit) => !failedOn(c) && !!of(c, "pass");
  const same = (c: Commit) => c === head || inputsOf(check, changed(c, head)).length === 0;

  const lastPass = commits.findIndex(passedOn);
  const lastFail = commits.findIndex((c) => !!failedOn(c));
  /** The landings from `from` back to the one before the newest pass older than it. */
  const landed = (from: number) => {
    const pass = commits.findIndex((c, i) => i >= from && passedOn(c));
    const end = pass === -1 ? commits.length - 1 : pass;
    return commits.slice(from, end).filter((c, i) => {
      const before = commits[from + i + 1];
      return before && inputsOf(check, changed(before, c)).length > 0;
    });
  };
  const at = (i: number) => commits[i] as Commit;
  const red = (i: number, again: boolean): Standing => ({
    check,
    state: "red",
    again,
    passed: commits.slice(i).find(passedOn),
    failed: { commit: at(i), source: failedOn(at(i))?.source ?? "" },
    covers: landed(i),
  });

  const failedNow = commits.findIndex((c) => !!failedOn(c) && same(c));
  if (failedNow !== -1) return red(failedNow, false);
  const passedNow = commits.find((c) => passedOn(c) && same(c));
  if (passedNow) return { check, state: "passed", again: false, passed: passedNow, covers: [] };
  if (lastFail !== -1 && (lastPass === -1 || lastFail < lastPass)) return red(lastFail, true);
  return { check, state: "due", again: false, passed: commits[lastPass], covers: landed(0) };
}

const short = (c: Commit) => c.sha.slice(0, 8);

export function line(s: Standing): string {
  const covers = s.covers.map((c) => `\n    ${short(c)} ${c.subject}`).join("");
  switch (s.state) {
    case "passed":
      return `${s.check} passed at ${s.passed ? short(s.passed) : "?"}`;
    case "due":
      return `${s.check} due: ${s.passed ? `it last passed at ${short(s.passed)}` : "no pass is known"}${s.passed ? `, and since then landed${covers}` : ""}`;
    case "red":
      return `${s.check} red at ${s.failed ? short(s.failed.commit) : "?"} (${s.failed?.source})${s.again ? ", to run again on what landed since" : ""}; it covers${covers || " nothing it reads: the same files passed before"}`;
  }
}

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const run = (file: string, args: string[]) =>
  execFileSync(file, args, { cwd: ROOT, encoding: "utf8", maxBuffer: 2 ** 27 });
const lines = (text: string) => text.split("\n").filter(Boolean);
const pause = (seconds: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, seconds * 1000);
};

/**
 * What `ask` answers, asked again after each of `pauses` (seconds) while it fails. GitHub now and then
 * says "not found" of a run it has just listed. When it still fails after the last one, that is the
 * answer: a run left out could be the one that failed, and main would be called green without it.
 */
export function asked<T>(
  ask: () => T,
  pauses = [2, 5, 15],
  wait: (seconds: number) => void = pause,
): T {
  for (const seconds of pauses) {
    try {
      return ask();
    } catch {
      wait(seconds);
    }
  }
  return ask();
}
const gh = (path: string) => asked(() => run("gh", ["api", path]));

/**
 * The answers of GitHub's newest runs that tested files main has had. A landing merged straight onto
 * what it was tested with has the same files as its pull request, whose answers then count for main.
 */
function onGitHub(commits: readonly Commit[]): Answer[] {
  const api = "repos/{owner}/{repo}/actions";
  const list = gh(`${api}/workflows/checks.yml/runs?per_page=100`);
  const { workflow_runs } = JSON.parse(list) as { workflow_runs: Run[] };
  return workflow_runs.flatMap((it) => {
    const sha = testedCommit(it);
    const tree = sha === it.head_sha ? it.head_commit?.tree_id : undefined;
    const commit = commits.find((c) => c.sha === sha || c.tree === tree);
    if (!commit) return [];
    const jobs = gh(`${api}/runs/${it.id}/jobs?filter=all&per_page=100`);
    return results((JSON.parse(jobs) as { jobs: Job[] }).jobs).flatMap(
      ({ check, state, detail }) =>
        state === "passed" || state === "failed"
          ? [
              {
                tree: commit.tree,
                check,
                state: state === "passed" ? "pass" : "fail",
                source: detail,
              },
            ]
          : [],
    );
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--also");
  const also = at === -1 ? undefined : args.splice(at, 2)[1];
  const [mode, which, ...rest] = args;
  const lists: Record<string, readonly Check[]> = { landing: LANDING, nightly: NIGHTLY };
  const checks = mode === undefined ? CHECKS : mode === "due" ? lists[which ?? ""] : undefined;
  if (!checks || rest.length > 0 || (at !== -1 && !also)) {
    console.error("usage: node scripts/main-checks.ts [due landing | due nightly] [--also <file>]");
    process.exit(2);
  }
  const head = process.env.MAIN_COMMIT || "HEAD";
  const commits = lines(
    run("git", ["log", "--first-parent", "-n", "200", "--format=%H%x09%T%x09%s", head]),
  ).map((l) => {
    const [sha = "", tree = "", ...subject] = l.split("\t");
    return { sha, tree, subject: subject.join(" ") };
  });
  const answers = onGitHub(commits);
  for (const l of also ? lines(readFileSync(also, "utf8")) : []) {
    const [tree = "", check = "", state = "", ...why] = l.split(" ");
    if (CHECKS.some((c) => c === check))
      answers.push({ tree, check, state, source: why.join(" ") });
  }
  const known = new Map<string, string[]>();
  const changed = (from: Commit, to: Commit) => {
    const key = `${from.tree} ${to.tree}`;
    const paths =
      known.get(key) ??
      lines(run("git", ["diff", "--name-only", "--no-renames", from.sha, to.sha]));
    known.set(key, paths);
    return paths;
  };
  for (const check of checks) {
    const s = standing(check, commits, answers, changed);
    if (mode === undefined) console.log(line(s));
    else if (s.state === "due" || s.again) console.log(check);
  }
}
