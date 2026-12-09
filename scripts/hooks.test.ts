import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

it("the pre-push hook runs just from the top folder without git's repository variables", () => {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), "squurl-hook-")));
  dirs.push(repo);
  // Run from inside a hook, this process may carry git's variables for the real repository.
  const clean = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
  );
  const git = (...a: string[]) => spawnSync("git", a, { cwd: repo, env: clean, encoding: "utf8" });
  git("init", "-q");
  mkdirSync(join(repo, "sub"));
  const bin = join(repo, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "just"), "#!/bin/sh\npwd\nenv | cut -d= -f1\n");
  chmodSync(join(bin, "just"), 0o755);
  const names = git("rev-parse", "--local-env-vars").stdout.split("\n").filter(Boolean);
  expect(names).toContain("GIT_DIR");
  const r = spawnSync(join(ROOT, ".githooks/pre-push"), [], {
    cwd: join(repo, "sub"),
    env: {
      ...clean,
      GIT_DIR: join(repo, ".git"),
      GIT_WORK_TREE: repo,
      GIT_INDEX_FILE: join(repo, ".git", "index"),
      PATH: `${bin}:${process.env.PATH}`,
    },
    encoding: "utf8",
  });
  expect(r.status).toBe(0);
  const [cwd, ...seen] = r.stdout.split("\n");
  expect(cwd).toBe(repo);
  for (const n of names) expect(seen).not.toContain(n);
});
