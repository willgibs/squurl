// The specs run against the built storybook-static, never the sources: a build older than a source
// it is made from would test the old bundle and pass. playwright.config.ts refuses to start then.
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const BUILT = fileURLToPath(new URL("../storybook-static/index.json", import.meta.url));
/** What the Storybook build reads: the workbench's stories and set-up, every package, the lock. */
const SOURCES = [
  "apps/workbench/src",
  "apps/workbench/.storybook",
  "apps/workbench/vite.config.ts",
  "apps/workbench/package.json",
  "packages",
  "pnpm-lock.yaml",
];
/** Folders and files the build never reads. */
const SKIP = new Set(["node_modules", "dist", "frozen", "conformance", "codegen"]);
const UNREAD = /\.(test\.tsx?|md)$/;

function newest(path: string, best: { path: string; at: number }): void {
  const s = statSync(path, { throwIfNoEntry: false });
  if (!s) return;
  if (s.isDirectory()) {
    for (const name of readdirSync(path)) if (!SKIP.has(name)) newest(join(path, name), best);
  } else if (!UNREAD.test(path) && s.mtimeMs > best.at) {
    best.path = path;
    best.at = s.mtimeMs;
  }
}

/** Why the build cannot be tested, naming the command that fixes it; undefined when it is fresh. */
export function staleBuild(): string | undefined {
  const fix =
    "run `pnpm --filter @squurl/workbench build` (`just ui-test` and `just ui-snap` build first)";
  const built = statSync(BUILT, { throwIfNoEntry: false });
  if (!built) return `apps/workbench/storybook-static is not built: ${fix}`;
  const best = { path: "", at: built.mtimeMs };
  for (const source of SOURCES) newest(join(ROOT, source), best);
  if (!best.path) return undefined;
  return `apps/workbench/storybook-static is older than ${relative(ROOT, best.path)}: ${fix}`;
}
