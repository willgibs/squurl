#!/usr/bin/env node
// Reads docs/parity.yaml, what Squurl does and the tests that hold it, prints how many features each
// area has, and fails when a feature has no test, names a test that is not in the repository, or
// carries a field this file does not know. A test may pass another file: `node scripts/parity.mjs
// <file>`; paths are still read from the repository's root.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const root = fileURLToPath(new URL("../", import.meta.url));
const file = process.argv[2] ?? resolve(root, "docs/parity.yaml");
const { features } = parse(readFileSync(file, "utf8"));

const text = (v) => typeof v === "string" && v.trim() !== "";
const FIELDS = { id: true, area: true, does: true, by_hand: false, tests: true };
const problems = [];
const ids = new Set();
const areas = new Map();

for (const feature of features) {
  const { id, area, tests } = feature;
  if (ids.has(id)) problems.push(`${id}: duplicate id`);
  ids.add(id);
  for (const key of Object.keys(feature)) {
    if (!(key in FIELDS)) problems.push(`${id}: unknown field "${key}"`);
  }
  for (const [key, required] of Object.entries(FIELDS)) {
    if (key === "tests") continue;
    if (required || key in feature) {
      if (!text(feature[key])) problems.push(`${id}: ${key} must say something`);
    }
  }
  if (!Array.isArray(tests) || tests.length === 0) problems.push(`${id}: has no tests`);
  else {
    for (const path of tests) {
      if (!existsSync(resolve(root, String(path)))) problems.push(`${id}: no such test: ${path}`);
    }
  }
  areas.set(area, (areas.get(area) ?? 0) + 1);
}

console.log(`parity: ${features.length} features`);
for (const [area, count] of areas) console.log(`  ${String(area).padEnd(13)} ${count}`);

if (problems.length > 0) {
  console.error("\nparity problems:");
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
