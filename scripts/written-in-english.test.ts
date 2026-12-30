import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// Without a locale an engine writes in the reader's language: "Freitag" in an English sentence, and
// in Turkish an "i" that no longer finds "Import". Dates go by `dateLocale` (packages/api).
const BY_THE_ENGINE =
  /toLocale(?:Date|Time)?String\((?:\)|undefined)|toLocale(?:Lower|Upper)Case\(\)|DateTimeFormat\((?:undefined|(?:clock\.)?locale,)/;

it("nothing people read is written in whatever language the engine has", () => {
  const files = execFileSync("git", ["ls-files", "packages/*.ts", "packages/*.tsx"], {
    encoding: "utf8",
  })
    .trim()
    .split("\n")
    .filter((f) => /\/src\//.test(f) && !/\.(?:test|stories)\.|date-locale\.ts$/.test(f));
  expect(files.length).toBeGreaterThan(300);
  const found = files.flatMap((f) =>
    readFileSync(f, "utf8")
      .split("\n")
      .flatMap((line, i) => (BY_THE_ENGINE.test(line) ? [`${f}:${i + 1} ${line.trim()}`] : [])),
  );
  expect(found).toEqual([]);
});
