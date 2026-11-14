import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

// `export const Menu = BaseMenu.Root` is a top-level property read, which bundlers must keep, so
// every page pulled in Menu, Popover and Dialog (about 14 KB gzipped) whether it used them or
// not. Re-export Base UI parts as functions instead.
test("no component re-exports a Base UI part as a top-level property read", () => {
  const dir = new URL("./components/", import.meta.url);
  const offenders = readdirSync(dir)
    .filter((f) => f.endsWith(".tsx"))
    .flatMap((f) =>
      readFileSync(new URL(f, dir), "utf8")
        .split("\n")
        .filter((line) => /^export const \w+ = Base\w+\.\w+/.test(line))
        .map((line) => `${f}: ${line}`),
    );
  expect(offenders).toEqual([]);
});
