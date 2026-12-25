// The last step of this package's build: the first frame's JavaScript stays under its budget, and
// the sample library's list rides only in the worker's chunk. It belongs to the build, not to the unit tests:
// those run before the build and would read whatever an older commit left in dist.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import samples from "@squurl/core-mock/sample-library" with { type: "json" };
import { FIRST_SCREEN, type FirstScreen } from "./first-screen.ts";

// What the first frame needs is 217 KB, nearly a third of it react-dom. Code for a page, a popover or
// a question goes in a part (`@squurl/app`'s `shell/parts.ts`), and what only parts call in a file no
// first module imports: a module comes whole, with everything any later part uses of it. Of Base UI
// only the triggers are here; what they open is a part (`@squurl/ui`'s `popupPart.tsx`).
const BUDGET = 228_000;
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

const titles = samples.items
  .map((i) => i.title)
  .sort((a, b) => b.length - a.length)
  .slice(0, 5);

/** The chunks a chunk imports statically, by file name: what loads with it. */
const imported = (text: string) =>
  [...text.matchAll(/\bimport\s*(?:[\w$*{}\s,]+from\s*)?["']\.\/([\w.-]+\.js)["']/g)].map(
    (m) => m[1] as string,
  );

const index = chunk("index-");
if (index !== null) {
  // The first frame loads the index chunk and whatever it imports: all of it counts. The build
  // keeps that in one chunk (vite.config.ts), so the rest is a problem too.
  const also = imported(index);
  for (const name of also)
    problems.push(`the index chunk imports ${name}: the first frame is split`);
  const size = [index, ...also.map((name) => readFileSync(new URL(name, assets), "utf8"))]
    .map((text) => gzipSync(text, { level: 6 }).length)
    .reduce((a, b) => a + b, 0);
  console.log(
    `mac-ui bundle: the first frame's chunk is ${Math.round(size / 1000)} KB gzipped, budget ${BUDGET / 1000} KB`,
  );
  const { modules } = JSON.parse(readFileSync(FIRST_SCREEN, "utf8")) as FirstScreen;
  writeFileSync(FIRST_SCREEN, JSON.stringify({ size, modules }));
  if (size >= BUDGET)
    problems.push(`the first frame's chunk is ${size} bytes gzipped, budget ${BUDGET}`);
  for (const title of titles)
    if (index.includes(title)) problems.push(`the index chunk holds the sample title "${title}"`);
}
const worker = chunk("mock-worker-");
if (worker !== null && !titles.every((title) => worker.includes(title)))
  problems.push("the worker's chunk does not hold the sample library's list");

for (const problem of problems) console.error(`mac-ui bundle: ${problem}`);
if (problems.length > 0) process.exit(1);
