import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { PROGRAMS } from "../packages/core-mock/src/programs.ts";

// A library holds files from strangers, and to open one can be to run it. So one function alone
// hands a file to macOS, and it takes only what `FileToOpen` has looked at (BRIDGE.md, "Files that
// are opened"). This finds a second way as it is written.

const NATIVE = fileURLToPath(new URL("../native/", import.meta.url));

const files = ["Sources", "App/Sources"].flatMap((root) =>
  readdirSync(join(NATIVE, root), { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".swift"))
    .map((file) => `${root}/${file}`),
);

/** The lines of code, outside comments, that say this, each with its file. */
const sayers = (what: RegExp) =>
  files
    .flatMap((file) =>
      readFileSync(join(NATIVE, file), "utf8")
        .split("\n")
        .filter((line) => !/^\s*\/\//.test(line) && what.test(line))
        .map((line) => `${file}: ${line.trim()}`),
    )
    .sort();

it("one function opens files, another web addresses, and nothing else opens anything", () => {
  expect(sayers(/NSWorkspace\.shared\.open(?:Application)?\(|\bNSWorkspace\(\)/)).toEqual([
    "Sources/SquurlShell/Native/FileCommands.swift: public func openFile(_ file: FileToOpen) -> Bool { NSWorkspace.shared.open(file.url) }",
    "Sources/SquurlShell/Native/HostCommands.swift: public func open(_ url: URL) -> Bool { NSWorkspace.shared.open(url) }",
  ]);
  // Chrome's host starts the app it is a part of, and takes no path from anybody.
  expect(sayers(/\bLSOpen|"\/usr\/bin\/open"/)).toEqual([
    'Sources/SquurlNativeHost/AppLink.swift: process.executableURL = URL(filePath: "/usr/bin/open")',
  ]);
});

it("a file to open is made where it is looked at, and nowhere else", () => {
  const makers = sayers(/\bFileToOpen\(/).map((line) => line.split(":")[0]);
  expect(new Set(makers)).toEqual(new Set(["Sources/SquurlShell/Native/FileCommands.swift"]));
});

it("both cores refuse the same endings from other apps", () => {
  const swift = readFileSync(join(NATIVE, "Sources/SquurlStore/FileKinds.swift"), "utf8");
  const list = /let programs: Set<String> = \[([\s\S]*?)\n {4}\]/.exec(swift)?.[1] ?? "";
  const endings = [...list.replace(/\/\/.*/g, "").matchAll(/"([^"]+)"/g)].map(
    ([, ending]) => ending,
  );
  expect(endings.length).toBeGreaterThan(80);
  expect([...PROGRAMS].sort()).toEqual(endings.sort());
});
