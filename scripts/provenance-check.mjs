// Fails when a picture, video or font tracked by git has no line in brand/PROVENANCE.md.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { missingProvenance } from "./notices-lib.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" })
  .split("\0")
  .filter(Boolean);
const missing = missingProvenance(tracked, readFileSync(`${ROOT}brand/PROVENANCE.md`, "utf8"));
if (missing.length) {
  for (const p of missing) console.error(`provenance: ${p} has no line in brand/PROVENANCE.md`);
  process.exit(1);
}
console.error("provenance: every tracked picture, video and font has a line");
