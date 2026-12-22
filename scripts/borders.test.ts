import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// The product never leans on the stand-in core: what it imports from the mock would ship in the
// app. A rule both cores share lives in packages/api. Tests and stories may use the mock, and so
// may a host app that opens the sample library.

const PACKAGES = fileURLToPath(new URL("../packages/", import.meta.url));
const PRODUCT = ["app", "ui", "data", "canvas"];

/** An import, export-from, dynamic import or require that names the mock core. */
const MOCK = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'][^"']*core-mock[^"']*["']/;
/** Files that exist to test or show the product, and are never built into it. */
const ASIDE = /\.(test|stories|fixture)\.tsx?$/;

function sources(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.(tsx?|mjs|js)$/.test(f) && !f.includes("node_modules") && !ASIDE.test(f))
    .map((f) => join(folder, f));
}

describe("the border to the mock core", () => {
  it("knows an import of it in each form", () => {
    for (const line of [
      'import { MockLibrary } from "@squurl/core-mock";',
      'export * from "@squurl/core-mock/sample";',
      'import "../../core-mock/src/index.ts";',
      'await import("@squurl/core-mock")',
    ])
      expect(line).toMatch(MOCK);
    expect("// core-mock has the same rule").not.toMatch(MOCK);
  });

  it.each(PRODUCT)("packages/%s does not import it", (name) => {
    const files = sources(join(PACKAGES, name));
    expect(files.length).toBeGreaterThan(5);
    expect(files.filter((f) => MOCK.test(readFileSync(f, "utf8")))).toEqual([]);
    const { dependencies = {} } = JSON.parse(
      readFileSync(join(PACKAGES, name, "package.json"), "utf8"),
    );
    expect(Object.keys(dependencies)).not.toContain("@squurl/core-mock");
  });
});
