// The one map from changed files to checks, for GitHub's jobs (.github/workflows/checks.yml) and for
// whoever runs a check on their own Mac: neither place can ask for less than the other.
//
//   git diff --name-only --no-renames <base>...<head> | node scripts/checks.ts [main]
//     the checks those files need, one per line; each is a `just` recipe. Without `main`, the ones a
//     landing waits for; with it, the long ones that run on main once a night.
//   ... | node scripts/checks.ts inputs <check>
//     the files among them that the check reads: with none, an earlier pass of it still holds
//   node scripts/checks.ts all
//     every check: what a release needs on its exact commit
//
// Before a landing: smoke and the walks, which have caught real faults there, and the whole Swift suite
// where a mistake would cost someone their library or let a program in (WHOLE_SWIFT). Main runs all
// three after each batch that landed, and at night the full browser runs; a change's author runs the
// tests, specs and stories it touches. ci.yml's `web` job is in neither list, because it runs on every
// pull request: lint, types, unit tests, the interface's build and the secret scan.
//
// A file belongs to a check when a change to it can change the check's result. A file no rule names
// needs every check; checks.test.ts holds that every tracked file has a rule. Node's own modules
// only: this runs before `pnpm install`.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** What main runs after landings. */
export const LANDING = ["swift", "smoke", "real"] as const;
/** `test-scripts` is the unit tests that skip on Linux, so in the `web` job. */
export const NIGHTLY = [
  "ui-test",
  "ui-snap",
  "site-test",
  "extension-real",
  "test-scripts",
] as const;
export const CHECKS = [...LANDING, ...NIGHTLY] as const;
export type Check = (typeof CHECKS)[number];

const ALL: readonly Check[] = CHECKS;
const NONE: readonly Check[] = [];
const WORKBENCH: readonly Check[] = ["ui-snap", "ui-test"];
/** The checks that build something with Vite, so read the TypeScript settings and the notices plugin. */
const BUNDLED: readonly Check[] = [
  "smoke",
  "real",
  "ui-snap",
  "ui-test",
  "site-test",
  "extension-real",
];
/** The page on the real core: in the app, and in a browser where it can be pressed. */
const CORE: readonly Check[] = ["smoke", "real"];

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** The app each check builds. The workbench is not here: it takes the stories of every package. */
const APPS: readonly (readonly [app: string, check: Check])[] = [
  ["site", "site-test"],
  ["extension", "extension-real"],
];

interface Manifest {
  name?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

const manifest = (folder: string): Manifest =>
  JSON.parse(readFileSync(`${ROOT}${folder}/package.json`, "utf8")) as Manifest;

/** The folders under packages/ an app is built from, through the workspace's own dependencies. */
function builtFrom(app: string, folders: ReadonlyMap<string, string>): Set<string> {
  const found = new Set<string>();
  const next = [`apps/${app}`];
  for (let folder = next.pop(); folder; folder = next.pop()) {
    const { dependencies, devDependencies } = manifest(folder);
    for (const name of Object.keys({ ...dependencies, ...devDependencies })) {
      const used = folders.get(name);
      if (!used || found.has(used)) continue;
      found.add(used);
      next.push(`packages/${used}`);
    }
  }
  return found;
}

let users: Map<string, Check[]> | undefined;

/** The nightly checks that build something from a package, read from the package.json files. */
function usersOf(folder: string): readonly Check[] {
  if (!users) {
    const names = readdirSync(`${ROOT}packages`, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .flatMap((d) => {
        try {
          return [[manifest(`packages/${d.name}`).name ?? "", d.name] as const];
        } catch {
          return []; // a folder a removed package left behind
        }
      });
    const folders = new Map(names);
    users = new Map(names.map(([, name]) => [name, [...WORKBENCH]]));
    for (const [app, check] of APPS) {
      for (const used of builtFrom(app, folders)) users.get(used)?.push(check);
    }
  }
  // A package the change removed: whatever used it changed its own package.json too.
  return users.get(folder) ?? NONE;
}

/**
 * Smoke and the walks are asked for by what meets the real core, not by all they bundle: a file that
 * holds the core's client. The rest of the interface is drawn and pressed against the mock, at night.
 */
function asksTheCore(path: string): readonly Check[] {
  let text = "";
  try {
    text = readFileSync(`${ROOT}${path}`, "utf8");
  } catch {
    return NONE; // removed: whoever used it changed too
  }
  return /\bCoreClient\b|\bclient\.(call|subscribe)\(/.test(text) ? CORE : NONE;
}

type Rule = readonly [
  pattern: RegExp,
  checks: readonly Check[] | ((path: string, folder: string) => readonly Check[]),
];

/** The first rule that matches a path decides. */
const RULES: readonly Rule[] = [
  // Words are read by nobody but people, except these.
  [/^docs\/protocols\//, ["swift"]], // tests hold the servers to these pages
  [/^brand\/PROVENANCE\.md$/, ["site-test"]], // a test compares the samples' block
  [/\.md$|^(docs|spikes|\.claude)\/|^LICENSE$/, NONE],

  // The unit tests Linux skips, and what they try out: install.sh, and the bench and its slot.
  [/^scripts\/(release\/|slot$|(release|slot|smoke-processes)\.test\.ts$)/, ["test-scripts"]],
  [/^native\/App\/scripts\/bench\.sh$/, ["test-scripts"]],

  // Other unit tests, and what only they, lint or a person's own tools read: ci.yml's `web` job.
  [/^(apps|packages)\/[^/]+\/src\/.*\.test\.tsx?$|^scripts\/.*\.test\.ts$/, NONE],
  [/^apps\/workbench\/tests\/(bench|film)\/|^apps\/workbench\/tests\/.*\.test\.ts$/, NONE],
  [/^(vitest\.config\.ts|biome\.json|packages\/api\/biome\.json|\.git[^/]+|\.editorconfig)$/, NONE],
  [/^\.githooks\/|^\.github\/workflows\/ci\.yml$|^tools\//, NONE],
  [
    /^scripts\/(icons|samples|new-samples|provenance-check|invisible-chars|notices|notices-lib)\.(ts|mjs)$/,
    NONE,
  ],
  [/^scripts\/notices\//, NONE],

  // What every check runs through. Not this map: it says which checks run, never how one ends.
  [/^scripts\/(checks|checks-github|main-checks)\.ts$/, NONE],
  [/^(justfile|Brewfile)$/, ALL],
  [/^\.github\//, CORE], // one job that starts and passes shows that the jobs still work
  // What every bundle is built with. The app's runs under its own content policy, which smoke and the walks see.
  [/^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.nvmrc)$/, BUNDLED],
  [/^tsconfig(\.base)?\.json$|^scripts\/notices-modules-plugin\./, BUNDLED],
  [/^scripts\/retry\.sh$/, ["swift", ...CORE, "extension-real"]], // fetching the Swift packages
  [/^scripts\/built-tree\.sh$/, ["smoke"]],

  // Native. The extension's test runs the real squurl and SquurlNativeHost.
  [/^native\/(Sources|Package\.)/, ["swift", ...CORE, "extension-real"]],
  [/^native\/Tests\/|^\.swift-format$/, ["swift"]],
  [/^native\/App\/scripts\/(pictures|update-test)\.sh$/, NONE],
  [/^native\/App\/scripts\/smoke-processes\.sh$/, ["swift", "smoke", "test-scripts"]],
  [/^native\/App\/scripts\/smoke-debug\.sh$/, ["smoke"]],
  [/^native\/App\//, ["swift", "smoke"]], // tests read Info.plist and smoke.sh
  [/^THIRD-PARTY-NOTICES\.json$/, ["swift", "smoke"]], // About's list: read by a test, copied into the app

  // Files read from outside their own folder.
  [/^apps\/workbench\/museum\//, WORKBENCH], // the stories' own pictures
  [/^apps\/workbench\/src\/shell\/media\/(clear|svg)\//, ["swift", ...WORKBENCH]], // and the tile each gets, and its drawing
  [/^apps\/site\/src\/static\/samples\/full\/prod-14\.webp$/, ["swift", "real", "site-test"]], // a test lifts its kettle out
  [/^apps\/site\/src\/static\/samples\//, ["real", "site-test"]], // the sample pictures, which the app copies
  [/^release\/changes\.json$/, [...WORKBENCH, "site-test"]], // What's New
  [/^release\//, ["site-test"]],
  // The extension's pictures of a page with many show every one of the record.
  [/^brand\/samples\//, ["extension-real", "site-test"]],
  [/^brand\//, NONE], // the masters of the icons, whose files lint compares
  [
    /^packages\/tokens\/src\/tokens\.css$|^packages\/app\/src\/(shell\/item-names\.json|any-app\/AnyApp\.tsx)$/,
    ["swift", ...WORKBENCH, "site-test"],
  ],

  // The interface and what is built from it.
  [/^packages\/[^/]+\/src\/.*\.stories\.tsx$/, WORKBENCH],
  [/^packages\/api\/conformance\/(adapters\/stdio|given-folders)\.ts$/, ["swift", "real"]],
  [/^packages\/api\/(codegen|conformance|frozen)\//, ["swift"]], // no bundle reads these
  [/^packages\/api\//, ["swift", ...BUNDLED]],
  [/^packages\/(core-client|data)\//, (_, folder) => [...CORE, ...usersOf(folder)]],
  // The wall, which few of its files show by a call of their own: it draws what the core sends, piece by
  // piece. Smoke waits for its first cards, and the walks press them.
  [/^packages\/(app)\/src\/grid\//, (_, folder) => [...CORE, ...usersOf(folder)]],
  // The board, which never calls the core itself: smoke opens one in the app, moves things and types on it.
  [/^packages\/(canvas)\/src\//, (_, folder) => ["smoke", ...usersOf(folder)]],
  [/^packages\/([^/]+)\//, (path, folder) => [...asksTheCore(path), ...usersOf(folder)]],
  [/^apps\/workbench\/(baselines|tests\/snap)\//, ["ui-snap"]],
  [/^apps\/workbench\/tests\/interaction\//, ["ui-test"]],
  [/^apps\/workbench\//, WORKBENCH],
  [/^apps\/mac-ui\/real\//, ["real"]],
  [/^apps\/mac-ui\//, CORE], // the bridge's end in the page
  [/^apps\/site\//, ["site-test"]],
  [/^apps\/extension\//, ["extension-real"]],
];

/** The checks one path is an input of, or undefined when no rule names it. */
export function rule(path: string): readonly Check[] | undefined {
  for (const [pattern, checks] of RULES) {
    const m = pattern.exec(path);
    if (m) return typeof checks === "function" ? checks(path, m[1] ?? "") : checks;
  }
  return undefined;
}

/** The contract, the library's schema and what is deleted from it, and who may ask the core for what. */
const WHOLE_SWIFT =
  /^packages\/api\/|^native\/(Package\.|Sources\/(SquurlStore\/(Schema|Deletion|Backup|Library(Package|Lock))|SquurlIPC\/|SquurlService\/))/;

/** What a landing waits for. Elsewhere in native code the author runs the suites of what changed. */
export function awaited(paths: readonly string[]): Check[] {
  const whole = paths.some((p) => WHOLE_SWIFT.test(p) || !rule(p));
  return checksFor(paths, LANDING).filter((c) => c !== "swift" || whole);
}

/** The checks of `from` these changed files need, in its order. */
export function checksFor(paths: readonly string[], from: readonly Check[] = CHECKS): Check[] {
  const needed = new Set(paths.flatMap((p) => rule(p) ?? ALL));
  return from.filter((c) => needed.has(c));
}

/** The files among these that `check` reads. A check this map does not know reads every file. */
export function inputsOf(check: string, paths: readonly string[]): string[] {
  const known = CHECKS.find((c) => c === check);
  return known ? paths.filter((p) => (rule(p) ?? ALL).includes(known)) : [...paths];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [mode = "landing", check, ...rest] = process.argv.slice(2);
  const known = mode === "inputs" ? !!check : !check && ["landing", "main", "all"].includes(mode);
  if (!known || rest.length > 0) {
    console.error(
      "usage: <changed files, one per line> | node scripts/checks.ts [main | inputs <check>]",
    );
    console.error("       node scripts/checks.ts all");
    process.exit(2);
  }
  const paths = mode === "all" ? [] : readFileSync(0, "utf8").split("\n").filter(Boolean);
  const lines = check
    ? inputsOf(check, paths)
    : mode === "all"
      ? CHECKS
      : mode === "main"
        ? checksFor(paths, NIGHTLY)
        : awaited(paths);
  if (lines.length > 0) console.log(lines.join("\n"));
}
