#!/usr/bin/env node
// Prints a status summary of docs/parity.yaml and fails if a row marked done has no tests.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const file = fileURLToPath(new URL("../docs/parity.yaml", import.meta.url));
const { rows } = parse(readFileSync(file, "utf8"));

const statuses = ["planned", "in-progress", "done"];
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
  const area = byArea.get(row.area) ?? { planned: 0, "in-progress": 0, done: 0 };
  if (row.status in area) area[row.status] += 1;
  byArea.set(row.area, area);
}

const total = rows.length;
const done = rows.filter((r) => r.status === "done").length;
console.log(`parity: ${done}/${total} done (${Math.round((done / total) * 100)}%)`);
for (const [area, c] of byArea) {
  console.log(
    `  ${area.padEnd(10)} done ${c.done}  in-progress ${c["in-progress"]}  planned ${c.planned}`,
  );
}

if (problems.length > 0) {
  console.error("\nparity problems:");
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
