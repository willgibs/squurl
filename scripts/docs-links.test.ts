// The pages a newcomer reads first link only to files that are in the repository.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const root = fileURLToPath(new URL("../", import.meta.url));
const tracked = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" }).split("\n");
const files = new Set(tracked);
const folders = new Set(tracked.map((f) => dirname(f)));
const pages = tracked.filter((f) =>
  /^(README\.md|docs\/[\w-]+\.md|docs\/(design|guides|dev)\/[\w-]+\.md)$/.test(f),
);

it("reads the README and the pages it points at", () => {
  for (const page of ["README.md", "docs/architecture.md", "docs/design/principles.md"])
    expect(pages).toContain(page);
});

it.each(pages)("%s links to files that exist", (page) => {
  const text = readFileSync(join(root, page), "utf8").replace(/```[\s\S]*?```/g, "");
  const links = [...text.matchAll(/\]\(([^)\s]+)\)|\bsrc(?:set)?="([^"\s]+)"/g)]
    .map(([, link, src]) => (link ?? src ?? "").replace(/#.*$/, ""))
    .filter((link) => link !== "" && !/^[a-z]+:/.test(link));
  const missing = links.filter((link) => {
    const path = normalize(join(dirname(page), link)).replace(/\/$/, "");
    return (
      !files.has(path) && !folders.has(path) && ![...folders].some((f) => f.startsWith(`${path}/`))
    );
  });
  expect(missing).toEqual([]);
});
