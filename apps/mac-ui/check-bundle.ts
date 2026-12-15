// The last step of this package's build: the first JavaScript stays under its budget, and the sample
// library's list rides only in the worker's chunk. It belongs to the build, not to the unit tests:
// those run before the build and would read whatever an older commit left in dist.
import { readdirSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import museum from "@squurl/app/sample-library" with { type: "json" };

const BUDGET = 300_000;
const assets = new URL("./dist/assets/", import.meta.url);
const files = readdirSync(assets).filter((f) => f.endsWith(".js"));
const problems: string[] = [];

/** The text of the one chunk whose name starts with `prefix`; null, and a problem noted, when there is not exactly one. */
function chunk(prefix: string): string | null {
  const found = files.filter((f) => f.startsWith(prefix));
  if (found.length === 1) return readFileSync(new URL(found[0] as string, assets), "utf8");
  problems.push(`expected one ${prefix}*.js in dist/assets, found ${found.length}`);
  return null;
}

const longest = museum.items.map((i) => i.title).sort((a, b) => b.length - a.length)[0] as string;
const titles = [longest, "Long Sampler"];

const index = chunk("index-");
if (index !== null) {
  const size = gzipSync(index, { level: 6 }).length;
  console.log(
    `mac-ui bundle: the index chunk is ${Math.round(size / 1000)} KB gzipped, budget ${BUDGET / 1000} KB`,
  );
  if (size >= BUDGET) problems.push(`the index chunk is ${size} bytes gzipped, budget ${BUDGET}`);
  for (const title of titles)
    if (index.includes(title)) problems.push(`the index chunk holds the sample title "${title}"`);
}
const worker = chunk("mock-worker-");
if (worker !== null && !worker.includes("Long Sampler"))
  problems.push("the worker's chunk does not hold the sample library's list");

for (const problem of problems) console.error(`mac-ui bundle: ${problem}`);
if (problems.length > 0) process.exit(1);
