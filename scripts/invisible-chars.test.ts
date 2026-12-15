import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, expect, it } from "vitest";

const SCRIPT = fileURLToPath(new URL("invisible-chars.mjs", import.meta.url));
// Built from code points: this file must pass the check it tests.
const ZWSP = String.fromCodePoint(0x200b);
const RLO = String.fromCodePoint(0x202e);
const LS = String.fromCodePoint(0x2028);
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function folder(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "squurl-invisible-")));
  dirs.push(dir);
  return dir;
}

function check(cwd: string, ...args: string[]) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: "utf8" });
}

it("names every raw invisible character by file, line, column and code point", () => {
  const dir = folder();
  writeFileSync(join(dir, "a.ts"), `const ok = "\\u200B";\nconst bad = "x${ZWSP}y${RLO}";\n`);
  writeFileSync(join(dir, "b.md"), `one${LS}two\n`);
  const r = check(dir, "a.ts", "b.md");
  expect(r.status).toBe(1);
  expect(r.stderr).toContain("a.ts:2:15 U+200B");
  expect(r.stderr).toContain("a.ts:2:17 U+202E");
  expect(r.stderr).toContain("b.md:1:4 U+2028");
  expect(r.stderr.trim().split("\n")).toHaveLength(3);
});

it("passes escapes, ordinary text and binary files", () => {
  const dir = folder();
  writeFileSync(join(dir, "a.ts"), 'const s = "\\u202E\\u{200B}"; // café, 日本, emoji 👩\n');
  // The bytes of U+200B inside a file with a NUL byte, and inside one that is not UTF-8.
  writeFileSync(join(dir, "pic.png"), Buffer.from([0x89, 0x00, 0xe2, 0x80, 0x8b]));
  writeFileSync(join(dir, "raw.bin"), Buffer.from([0xff, 0xfe, 0xe2, 0x80, 0x8b]));
  const r = check(dir, "a.ts", "pic.png", "raw.bin", "deleted.ts");
  expect(r.stderr).toBe("");
  expect(r.status).toBe(0);
});

it("--staged reads what is staged, not what is on disk", () => {
  const dir = folder();
  const clean = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
  );
  const git = (...a: string[]) => spawnSync("git", a, { cwd: dir, env: clean, encoding: "utf8" });
  git("init", "-q");
  writeFileSync(join(dir, "a.ts"), `const bad = "${ZWSP}";\n`);
  git("add", "a.ts");
  writeFileSync(join(dir, "a.ts"), 'const ok = "\\u200B";\n');
  const staged = spawnSync(process.execPath, [SCRIPT, "--staged"], {
    cwd: dir,
    env: clean,
    encoding: "utf8",
  });
  expect(staged.status).toBe(1);
  expect(staged.stderr).toContain("a.ts:1:14 U+200B");
  expect(check(dir, "a.ts").status).toBe(0);
});
