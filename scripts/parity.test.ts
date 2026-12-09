// `just parity` fails when a done row names a test path that is not in the repository.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "parity-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function run(rows: string): ReturnType<typeof spawnSync> {
  const file = join(dir, `${Math.random().toString(36).slice(2)}.yaml`);
  writeFileSync(file, `rows:\n${rows}`);
  return spawnSync("node", ["scripts/parity.mjs", file], { encoding: "utf8" });
}

const row = (id: string, status: string, test: string): string =>
  `  - id: ${id}\n    area: a\n    status: ${status}\n    reference: r\n    tests:\n      - ${test}\n`;

describe("parity", () => {
  it("passes when every done row's tests exist, a file or a folder", () => {
    const r = run(row("one", "done", "scripts/parity.mjs") + row("two", "done", "scripts/notices"));
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
  });

  it("fails with one line naming the row and the missing path", () => {
    const r = run(
      row("one", "done", "scripts/parity.mjs") + row("two", "done", "scripts/nope.test.ts"),
    );
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("  two: no such test: scripts/nope.test.ts\n");
    expect(r.stderr).not.toContain("one:");
  });

  it("does not check rows that are not done", () => {
    const r = run(row("one", "in-progress", "scripts/nope.test.ts"));
    expect(r.status).toBe(0);
  });

  it("passes on the repository's own rows", () => {
    expect(() => execFileSync("node", ["scripts/parity.mjs"], { encoding: "utf8" })).not.toThrow();
  });
});
