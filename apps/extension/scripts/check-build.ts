// Fails the production build if its manifest asks for more than it should or carries a `key`, if any
// file contains a test-only hook or names a store that outlasts Chrome beyond the one kept choice, or
// if it breaks the store's rules (the app's version, store/listing.md). Runs after `wxt build` and
// `wxt zip` (package.json `build` and `package`).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { checkProductionBuild, checkSources, extensionVersion } from "../src/build-check.ts";

const dir = new URL("../.output/chrome-mv3/", import.meta.url).pathname;
const files: Record<string, string> = {};
for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const path = join(entry.parentPath, entry.name);
  files[path.slice(dir.length)] = readFileSync(path, "latin1");
}
const manifestText = files["manifest.json"];
if (manifestText === undefined) {
  console.error(`check-build: no manifest.json in ${dir}`);
  process.exit(1);
}
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const release = {
  version: extensionVersion(read("../../../native/Sources/SquurlModels/AppVersion.swift")),
  listing: read("../store/listing.md"),
};
const src = new URL("../src/", import.meta.url).pathname;
const sources: Record<string, string> = {};
for (const path of readdirSync(src, { recursive: true, encoding: "utf8" })) {
  // This check itself names what it looks for, and so do the tests.
  if (!/\.(ts|html)$/.test(path) || /\.test\.ts$|^build-check\.ts$/.test(path)) continue;
  sources[path] = readFileSync(join(src, path), "utf8");
}
const problems = [
  ...checkProductionBuild(JSON.parse(manifestText), files, release),
  ...checkSources(sources),
];
if (problems.length > 0) {
  for (const p of problems) console.error(`check-build: ${p}`);
  process.exit(1);
}
console.log(`check-build: ${Object.keys(files).length} files, production manifest and bundle OK`);
