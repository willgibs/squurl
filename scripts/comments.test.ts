import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

// A comment explains the code to someone who has only the code. These name a plan, a drawing or a
// discussion that is not in the repository: say what was decided there instead.
const PRIVATE = [
  /\b(?:design )?round \d+\b/i, // the round of a design
  /\bR\d{1,2}-\d/, // a drawing of one
  /\b[Ll]anes? [A-Z]{2}\d?\b/, // a piece of the plan
  /\b(?:a later|another|this|the \w+) lane(?:'s)?\b(?! (?:is|until|checks|like))/,
  /\bphase \d/i,
  /\brecipes? §|\(§\d/,
  /\bdecisions? \d+\b/i,
  /\bFable\b/,
];

const ROOT = fileURLToPath(new URL("../", import.meta.url));

const files = execFileSync("git", ["ls-files", "packages", "apps", "native", "scripts"], {
  cwd: ROOT,
  encoding: "utf8",
})
  .split("\n")
  .filter((file) => /\.(?:swift|tsx?|mjs|css|sh)$/.test(file))
  .filter(
    (file) => !/\.gen\.|\/Generated\/|^packages\/api\/|^scripts\/comments\.test\.ts$/.test(file),
  );

/** The comment on each line, roughly: what follows `//`, `#` or `/*`, and the lines of a block. */
function comments(text: string): [line: number, comment: string][] {
  const out: [number, string][] = [];
  let inBlock = false;
  for (const [i, line] of text.split("\n").entries()) {
    const opens = line.indexOf("/*");
    const starts = inBlock ? 0 : line.search(/(?:^|\s)(?:\/\/|#(?![!"]))|\/\*/);
    if (starts >= 0) out.push([i + 1, line.slice(starts)]);
    if (opens >= 0 && !inBlock) inBlock = !line.includes("*/", opens + 2);
    else if (inBlock) inBlock = !line.includes("*/");
  }
  return out;
}

it("no comment cites a paper that a reader does not have", () => {
  const cited = files.flatMap((file) =>
    comments(readFileSync(`${ROOT}${file}`, "utf8"))
      .filter(([, comment]) => PRIVATE.some((name) => name.test(comment)))
      .map(([line, comment]) => `${file}:${line} ${comment.trim()}`),
  );
  expect(cited).toEqual([]);
});
