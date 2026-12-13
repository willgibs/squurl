// Fails `just extension-package` unless the zip holds exactly the files of the release build, with
// manifest.json at its root, byte for byte the build's. Runs after `wxt zip` and check-build.ts.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { extensionVersion } from "../src/build-check.ts";

const here = (path: string) => new URL(path, import.meta.url).pathname;
const version = extensionVersion(
  readFileSync(here("../../../native/Sources/SquurlModels/AppVersion.swift"), "utf8"),
);
const dir = here("../.output/chrome-mv3/");
const zip = here(`../.output/squurl-${version}-chrome.zip`);

const built = readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile())
  .map((e) => join(e.parentPath, e.name).slice(dir.length))
  .sort();
const zipped = execFileSync("unzip", ["-Z1", zip], { encoding: "utf8" })
  .split("\n")
  .filter((line) => line !== "" && !line.endsWith("/"))
  .sort();
const problems: string[] = [];
if (JSON.stringify(zipped) !== JSON.stringify(built)) {
  problems.push(`the zip holds ${zipped.join(", ")}; the build holds ${built.join(", ")}`);
}
const manifest = execFileSync("unzip", ["-p", zip, "manifest.json"]);
if (!manifest.equals(readFileSync(join(dir, "manifest.json")))) {
  problems.push("the zip's manifest.json is not the build's");
}
if (problems.length > 0) {
  for (const p of problems) console.error(`check-zip: ${p}`);
  process.exit(1);
}
console.log(
  `check-zip: ${zip.split("/").pop()}, ${zipped.length} files, manifest.json at its root`,
);
