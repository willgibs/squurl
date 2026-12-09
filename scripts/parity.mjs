#!/usr/bin/env node
// Prints a status summary of docs/parity.yaml and fails if a row marked done has no tests,
// names a test path that is not in the repository, a kept row has no reference, or an after_1_0
// is not a list of strings. A test may pass another file: `node scripts/parity.mjs <file>`; paths
// are still read from the repository's root.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const root = fileURLToPath(new URL("../", import.meta.url));
const file = process.argv[2] ?? resolve(root, "docs/parity.yaml");
const { rows } = parse(readFileSync(file, "utf8"));

const statuses = ["planned", "in-progress", "done", "later"];
const problems = [];
const ids = new Set();
const byArea = new Map();

for (const row of rows) {
  if (ids.has(row.id)) problems.push(`${row.id}: duplicate id`);
  ids.add(row.id);
  if (!statuses.includes(row.status)) problems.push(`${row.id}: unknown status "${row.status}"`);
  if (row.status === "done" && (!Array.isArray(row.tests) || row.tests.length === 0)) {
    problems.push(`${row.id}: marked done but has no tests`);
  }
  if (row.status === "done" && Array.isArray(row.tests)) {
    for (const path of row.tests) {
      if (!existsSync(resolve(root, String(path))))
        problems.push(`${row.id}: no such test: ${path}`);
    }
  }
  if (row.status !== "later" && (typeof row.reference !== "string" || row.reference === "")) {
    problems.push(`${row.id}: has no reference`);
  }
  if (
    row.after_1_0 !== undefined &&
    !(
      Array.isArray(row.after_1_0) &&
      row.after_1_0.every((s) => typeof s === "string" && s.trim() !== "")
    )
  ) {
    problems.push(`${row.id}: after_1_0 must be a list of non-empty strings`);
  }
  const area = byArea.get(row.area) ?? { planned: 0, "in-progress": 0, done: 0, later: 0 };
  if (row.status in area) area[row.status] += 1;
  byArea.set(row.area, area);
}

const later = rows.filter((r) => r.status === "later").length;
const kept = rows.length - later;
const done = rows.filter((r) => r.status === "done").length;
console.log(`parity: ${done}/${kept} done (${Math.round((done / kept) * 100)}%), ${later} later`);
for (const [area, c] of byArea) {
  const tail = c.later > 0 ? ` later ${c.later}` : "";
  console.log(
    `  ${area.padEnd(10)} done ${c.done}  in-progress ${c["in-progress"]}  planned ${c.planned}${tail}`,
  );
}

if (problems.length > 0) {
  console.error("\nparity problems:");
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
