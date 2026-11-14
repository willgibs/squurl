import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";

// One consent surface: in the interface (ui, app, data), only the pairing store sends
// `clients.answerPairing`, and only the pairing panel calls the store's `answer`. Settings can
// bring a request up in the panel (PairingStore.review) but never answer it.

const packages = join(import.meta.dirname, "..", "..", "..");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : sources(path);
    return /\.tsx?$/.test(name) && !/\.(test|stories)\.tsx?$/.test(name) ? [path] : [];
  });
}

const files = ["ui", "app", "data"].flatMap((p) => sources(join(packages, p, "src")));
const using = (pattern: RegExp) =>
  files.filter((f) => pattern.test(readFileSync(f, "utf8"))).map((f) => relative(packages, f));

it("only the pairing store sends clients.answerPairing", () => {
  expect(files.length).toBeGreaterThan(20);
  expect(using(/clients\.answerPairing/)).toEqual(["data/src/pairing.ts"]);
});

it("only the pairing prompt answers through the store", () => {
  expect(using(/\.answer\(/)).toEqual(["app/src/shell/Pairing.tsx"]);
});
