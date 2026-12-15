// What a machine can check of docs/design/words.md, over the files whose text a person or an
// agent reads. Comments are left out; code has no curly apostrophes and none of these words.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const root = new URL("../", import.meta.url);
const files = execFileSync(
  "git",
  [
    "ls-files",
    "packages/app/src",
    "packages/ui/src/components",
    "apps/extension/src",
    "apps/site/src/content",
    "apps/site/src/client",
    "native/Sources",
  ],
  { cwd: root, encoding: "utf8" },
)
  .split("\n")
  .filter((f) => /\.(tsx?|swift|html)$/.test(f))
  // The contract's own words are the schemas' to change; the rest speaks to a builder only
  // (AppUpdates holds Sparkle's own sentence).
  .filter(
    (f) =>
      !/build-check|AppUpdates|\.test\.|\.stories\.|Generated\/|ContractSchemas|Smoke|Bench|Fake/.test(
        f,
      ),
  );

const RULES: [string, RegExp][] = [
  ["no exclamation mark", /[A-Za-z]!["`<]/],
  ["no straight apostrophe", /[a-z]'(s|t|re|ve|ll)\b|[a-z]s' [a-z]/],
  // "Don’t Allow" is the Mac's own button.
  ["no contraction", /(?:n’t\b(?! Allow)|’(re|ve|ll)\b|\b([Ii]t|[Tt]hat|[Tt]here)’s\b)/],
  ["no banned word", /\b(please|sorry|oops|successfully|simply|our)\b/i],
  ["no (s)", /\b(item|picture|image|file|collection|tag|app)\(s\)["’ .]/],
  ["one mark for a path through menus", /Settings → /],
];

/** The lines of a file that are not comments, with their numbers. */
function lines(file: string): [number, string][] {
  const text = readFileSync(new URL(file, root), "utf8").replace(
    /\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g,
    (c) => c.replace(/[^\n]/g, " "),
  );
  return text
    .split("\n")
    .map((line, i): [number, string] => [i + 1, line.replace(/(^|\s)\/\/.*$/, "")])
    .filter(([, line]) => line.trim() !== "");
}

describe("every sentence is in one voice (docs/design/words.md)", () => {
  it("reads the files it means to", () => {
    for (const f of [
      "packages/app/src/shell/messages.ts",
      "packages/ui/src/components/AgentsPage.tsx",
      "apps/extension/src/popup-view.ts",
      "apps/site/src/content/guides.tsx",
      "native/Sources/SquurlMCP/ReadTools.swift",
      "native/Sources/squurl/CLIParsing.swift",
    ])
      expect(files).toContain(f);
  });

  const all = files.map((f) => [f, lines(f)] as const);
  it.each(RULES)("%s", (_rule, pattern) => {
    const found = all.flatMap(([f, of]) =>
      of.filter(([, line]) => pattern.test(line)).map(([n, line]) => `${f}:${n} ${line.trim()}`),
    );
    expect(found).toEqual([]);
  });
});
