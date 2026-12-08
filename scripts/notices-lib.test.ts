import { describe, expect, it } from "vitest";
import {
  licenseAllowed,
  licenseProblems,
  mergePackages,
  missingProvenance,
  needsProvenance,
  provenancePatterns,
  renderMarkdown,
  staleReport,
  staleReviewed,
} from "./notices-lib.mjs";

const pkg = (name: string, license: string, usedBy = "app") => ({
  name,
  version: "1.0.0",
  license,
  text: "text\n",
  usedBy: [usedBy],
});

describe("license classification", () => {
  it("allows the permissive licenses and OFL", () => {
    for (const l of [
      "MIT",
      "BSD-2-Clause",
      "BSD-3-Clause",
      "Apache-2.0",
      "ISC",
      "0BSD",
      "OFL-1.1",
    ]) {
      expect(licenseAllowed(l)).toBe(true);
    }
  });
  it("refuses copyleft, unknown and missing licenses", () => {
    for (const l of ["GPL-3.0", "LGPL-2.1", "MPL-2.0", "SEE LICENSE IN x", "", undefined]) {
      expect(licenseAllowed(l)).toBe(false);
    }
  });
  it("passes only an exact id: expressions, spacing and control characters fail", () => {
    for (const l of [
      "MIT OR Apache-2.0",
      "(MIT)",
      "MIT AND ISC",
      " MIT",
      "MIT\n",
      "mit",
      "GPL-3.0 OR MIT",
    ]) {
      expect(licenseAllowed(l)).toBe(false);
    }
    expect(licenseAllowed({ type: "MIT" })).toBe(false);
  });
  it("names the package and its license when the gate fails", () => {
    expect(licenseProblems([pkg("copyleft", "GPL-3.0"), pkg("fine", "MIT")])).toEqual([
      "license: copyleft is under GPL-3.0, which is not on the allowed list",
    ]);
  });
});

describe("the reviewed list", () => {
  const reviewed = [{ name: "sparkle", license: "MIT", reason: "read by hand" }];
  it("passes a reviewed package only while its license is the reviewed one", () => {
    expect(licenseProblems([pkg("odd", "GPL-3.0")], [{ name: "odd", license: "GPL-3.0" }])).toEqual(
      [],
    );
    expect(
      licenseProblems([pkg("odd", "LGPL-3.0")], [{ name: "odd", license: "GPL-3.0" }]),
    ).toHaveLength(1);
  });
  it("reports an entry that matches nothing shipped", () => {
    expect(staleReviewed([pkg("other", "MIT")], reviewed)).toEqual([
      "reviewed: sparkle (MIT) no longer matches a shipped package",
    ]);
    expect(staleReviewed([pkg("sparkle", "MIT")], reviewed)).toEqual([]);
  });
});

describe("the notices", () => {
  it("merges bundles, sorts by name and keeps a fixed bundle order", () => {
    const merged = mergePackages({
      site: [pkg("zod", "MIT", "site"), pkg("react", "MIT", "site")],
      app: [pkg("react", "MIT", "app")],
    });
    expect(merged.map((p) => p.name)).toEqual(["react", "zod"]);
    expect(merged[0]?.usedBy).toEqual(["app", "site"]);
  });
  it("opens with the About sentence and carries each text", () => {
    const md = renderMarkdown([{ ...pkg("react", "MIT"), usedBy: ["app"] }]);
    expect(md).toContain(
      "Squurl is built with these libraries and uses each under the license shown.",
    );
    expect(md).toContain("## react 1.0.0");
    expect(md).toContain("License: MIT. Used by: app.");
    expect(
      md.startsWith(
        "Squurl is built with these libraries and uses each under the license shown.\n",
      ),
    ).toBe(true);
  });
  it("keeps hostile fields on one line and a license text inside its fence", () => {
    const md = renderMarkdown([
      {
        ...pkg("evil\n## injected", "MIT\r\nX"),
        version: "1\u0000",
        text: "a\n~~~~\n# not a heading\n",
      },
    ]);
    expect(md).toContain("## evil ## injected 1 \n");
    expect(md).toContain("License: MIT  X. Used by: app.");
    expect(md).not.toMatch(/^## injected/m);
    expect(md).toContain("~~~~~text\na\n~~~~\n# not a heading\n~~~~~\n");
    expect(licenseProblems([pkg("x\nlicense: y", "GPL\nok")])).toEqual([
      "license: x license: y is under GPL ok, which is not on the allowed list",
    ]);
  });
  it("reports each stale file and says what to run", () => {
    const report = staleReport([
      { path: "a.md", wanted: "x", actual: "x" },
      { path: "b.json", wanted: "x", actual: null },
    ]);
    expect(report).toEqual([
      "stale: b.json differs from what the build ships",
      "Run `just notices` and commit the result.",
    ]);
    expect(staleReport([{ path: "a", wanted: "x", actual: "x" }])).toEqual([]);
  });
});

describe("provenance", () => {
  const md = "- `a/hero.webp`, `a/hero@2x.webp`: x\n- `m/*.png`: y\n- `assets/one.jpg`: z";
  it("skips baselines and any -snapshots folder", () => {
    expect(needsProvenance("apps/workbench/baselines/x/y.png")).toBe(false);
    expect(needsProvenance("apps/site/tests/site.spec.ts-snapshots/home.png")).toBe(false);
    expect(needsProvenance("docs/a.png")).toBe(true);
    expect(needsProvenance("src/code.ts")).toBe(false);
  });
  it("reads paths and globs from the backticks", () => {
    expect(provenancePatterns(md)).toEqual([
      "a/hero.webp",
      "a/hero@2x.webp",
      "m/*.png",
      "assets/one.jpg",
    ]);
  });
  it("lists tracked pictures with no line", () => {
    const tracked = ["a/hero.webp", "m/a.png", "m/sub/b.png", "assets/two.jpg", "x/baselines.ts"];
    expect(missingProvenance(tracked, md)).toEqual(["m/sub/b.png", "assets/two.jpg"]);
  });
});
