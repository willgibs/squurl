// `just parity` fails when a feature names a test path that is not in the repository.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "parity-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function run(features: string): ReturnType<typeof spawnSync> {
  const file = join(dir, `${Math.random().toString(36).slice(2)}.yaml`);
  writeFileSync(file, `features:\n${features}`);
  return spawnSync("node", ["scripts/parity.mjs", file], { encoding: "utf8" });
}

const feature = (id: string, test: string): string =>
  `  - id: ${id}\n    area: a\n    does: b\n    tests:\n      - ${test}\n`;

describe("parity", () => {
  it("passes when every feature's tests exist, a file or a folder", () => {
    const r = run(feature("one", "scripts/parity.mjs") + feature("two", "scripts/notices"));
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
  });

  it("fails with one line naming the feature and the missing path", () => {
    const r = run(feature("one", "scripts/parity.mjs") + feature("two", "scripts/nope.test.ts"));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("  two: no such test: scripts/nope.test.ts\n");
    expect(r.stderr).not.toContain("one:");
  });

  it("refuses a feature with no tests, and a field it does not know", () => {
    const r = run(
      "  - id: one\n    area: a\n    does: b\n    tests: []\n" +
        "  - id: two\n    area: a\n    does: b\n    status: later\n    tests:\n      - justfile\n",
    );
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("  one: has no tests\n");
    expect(r.stderr).toContain('  two: unknown field "status"\n');
  });

  it("the repository's own docs/parity.yaml names no missing path", () => {
    expect(() => execFileSync("node", ["scripts/parity.mjs"], { encoding: "utf8" })).not.toThrow();
  });
});
