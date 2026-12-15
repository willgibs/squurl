import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function repo() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "squurl-built-tree-")));
  dirs.push(dir);
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
  );
  const git = (...a: string[]) =>
    spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], {
      cwd: dir,
      env,
      encoding: "utf8",
    });
  git("init", "-q");
  mkdirSync(join(dir, "scripts"));
  copyFileSync(join(ROOT, "scripts/built-tree.sh"), join(dir, "scripts/built-tree.sh"));
  writeFileSync(join(dir, ".gitignore"), "native/.build/\n");
  writeFileSync(join(dir, "a.txt"), "one\n");
  git("add", ".");
  git("commit", "-qm", "one");
  const run = (...a: string[]) =>
    spawnSync("bash", ["scripts/built-tree.sh", ...a], { cwd: dir, env, encoding: "utf8" }).status;
  const build = (config: "Release" | "Debug") =>
    mkdirSync(join(dir, "native/.build/xcode/Build/Products", config, "Squurl.app"), {
      recursive: true,
    });
  return { dir, git, run, build };
}

it("matches only the clean tree both apps were built from", () => {
  const r = repo();
  expect(r.run("check", "release", "debug")).toBe(1);
  expect(r.run("forget", "release")).toBe(0);
  expect(r.run("forget", "debug")).toBe(0);
  r.build("Release");
  r.build("Debug");
  expect(r.run("mark", "release")).toBe(0);
  expect(r.run("check", "release", "debug")).toBe(1);
  expect(r.run("mark", "debug")).toBe(0);
  expect(r.run("check", "release", "debug")).toBe(0);

  // An edit on disk, committed or not, is a different tree.
  writeFileSync(join(r.dir, "a.txt"), "two\n");
  expect(r.run("check", "release", "debug")).toBe(1);
  r.git("commit", "-qam", "two");
  expect(r.run("check", "release", "debug")).toBe(1);
  r.git("checkout", "-q", "HEAD~1");
  expect(r.run("check", "release", "debug")).toBe(0);

  // An untracked file could be in the build, so it never matches.
  writeFileSync(join(r.dir, "new.txt"), "x\n");
  expect(r.run("check", "release")).toBe(1);
  rmSync(join(r.dir, "new.txt"));

  // A build that starts forgets its tree, so one that stops halfway matches nothing.
  expect(r.run("forget", "debug")).toBe(0);
  expect(r.run("check", "release")).toBe(0);
  expect(r.run("check", "release", "debug")).toBe(1);
});

it("does not mark a dirty checkout, a missing app or a tree committed during the build", () => {
  const r = repo();
  expect(r.run("forget", "release")).toBe(0);
  expect(r.run("mark", "release")).toBe(0);
  r.build("Release");
  writeFileSync(join(r.dir, "a.txt"), "dirty\n");
  expect(r.run("mark", "release")).toBe(0);
  r.git("checkout", "-q", "a.txt");
  expect(r.run("check", "release")).toBe(1);
  expect(r.run("check", "nonsense")).toBe(1);

  // A commit while the build ran: the app is from the tree before it, so nothing is marked.
  expect(r.run("forget", "release")).toBe(0);
  writeFileSync(join(r.dir, "a.txt"), "three\n");
  r.git("commit", "-qam", "three");
  expect(r.run("mark", "release")).toBe(0);
  expect(r.run("check", "release")).toBe(1);
  // Marking again changes nothing until a build starts afresh from this tree.
  expect(r.run("mark", "release")).toBe(0);
  expect(r.run("check", "release")).toBe(1);
  expect(r.run("forget", "release")).toBe(0);
  expect(r.run("mark", "release")).toBe(0);
  expect(r.run("check", "release")).toBe(0);
});
