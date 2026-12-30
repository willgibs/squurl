import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// SwiftPM lets a target import a module that only comes along with one it names. But when that
// module changes, `swift build` (the engine before Xcode 27, on GitHub's Macs) then leaves the
// target's files as they were, compiled against the old one: at best the link fails.

const NATIVE = fileURLToPath(new URL("../native/", import.meta.url));

/** Each target of the package file, with the modules and products it names. */
function targets(manifest: string) {
  const code = manifest.replace(/^\s*\/\/.*$/gm, "");
  const starts = [...code.matchAll(/\.(target|testTarget|executableTarget)\(\s*name: "([\w-]+)"/g)];
  return starts.map((start, i) => {
    const body = code.slice(start.index, starts[i + 1]?.index);
    const list = body.match(/dependencies: \[([^\]]*)\]/)?.[1] ?? "";
    const names = [...list.replace(/package: "[^"]*"/g, "").matchAll(/"([\w-]+)"/g)];
    const name = start[2] as string;
    const own = body.match(/\bpath: "([^"]+)"/)?.[1];
    return {
      name,
      folder: join(NATIVE, own ?? join(start[1] === "testTarget" ? "Tests" : "Sources", name)),
      names: new Set(names.map((n) => n[1])),
    };
  });
}

/** What the Swift files of a folder import. */
function imports(folder: string) {
  const found = new Set<string>();
  for (const file of readdirSync(folder, { recursive: true, encoding: "utf8" })) {
    if (!file.endsWith(".swift")) continue;
    const lines = readFileSync(join(folder, file), "utf8").matchAll(
      /^\s*(?:@\w+(?:\(\w+\))? |public |package |internal |fileprivate |private )*import (?:(?:struct|class|enum|protocol|typealias|func|let|var) )?(\w+)/gm,
    );
    for (const line of lines) found.add(line[1] as string);
  }
  return found;
}

describe("native/Package.swift", () => {
  const manifest = readFileSync(join(NATIVE, "Package.swift"), "utf8");
  const all = targets(manifest);
  const products = [...manifest.matchAll(/\.product\(name: "(\w+)"/g)].map((p) => p[1] as string);
  const known = new Set([...all.map((t) => t.name), ...products]);

  it("is read whole", () => {
    expect(all.length).toBe(
      manifest.match(/^\s*\.(?:target|testTarget|executableTarget)\(/gm)?.length,
    );
    expect(all.find((t) => t.name === "SquurlIPCTests")?.names).toContain("SquurlIPC");
    expect(imports(join(NATIVE, "Tests/SquurlIPCTests"))).toContain("SquurlModels");
  });

  it.each(all.map((t) => [t.name, t] as const))("%s names every module it imports", (_, target) => {
    const missing = [...imports(target.folder)].filter(
      (module) => known.has(module) && module !== target.name && !target.names.has(module),
    );
    expect(missing).toEqual([]);
  });
});
