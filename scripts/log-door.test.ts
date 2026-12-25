import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

// Any program of the person can read what the app writes to the Mac's log in public. So a value goes
// there through `LogLine`, which leaves out names, paths and addresses, or it is one of these, which
// hold none. A new public value is one or the other, and whoever adds it here has looked.
const PLAIN = [
  "Host/FrameRate.swift: featureKey",
  "Host/FrameRate.swift: line",
  "Host/ShellHost.swift: shown.line",
  "Library/LibraryHost.swift: failure.reason",
  "Library/LibraryHost.swift: failure.step",
  "Native/OpenedFiles.swift: batch.paths.count",
  "Native/OpenedFiles.swift: files.count",
  "Native/OpenedFiles.swift: files.count - max(room, 0)",
  "Native/OpenedFiles.swift: kept.count",
  "Native/OpenedFiles.swift: self.heldCount",
  // One of three words: why no library is open.
  "Service/AppService.swift: why.rawValue",
  "Service/BrowserExtension.swift: Self.words(place)",
];

const NATIVE = fileURLToPath(new URL("../native/", import.meta.url));

// What runs only for our own checks has a scratch library and says whatever it likes.
const files = ["Sources", "App/Sources"].flatMap((root) =>
  readdirSync(join(NATIVE, root), { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".swift") && !file.startsWith("SquurlShellChecks/"))
    .map((file) => `${root}/${file}`),
);

it("what the log says in public holds no name, path or address", () => {
  const seen = new Set<string>();
  for (const file of files) {
    const text = readFileSync(join(NATIVE, file), "utf8");
    const values = [...text.matchAll(/\\\(([^\n]*?), privacy: \.public\)/g)].map((m) => m[1] ?? "");
    expect(values.length, file).toBe(text.split("privacy: .public").length - 1);
    for (const value of values) {
      if (value.startsWith("LogLine.")) continue;
      const said = `${file.split("/SquurlShell/")[1] ?? file}: ${value}`;
      expect(PLAIN).toContain(said);
      seen.add(said);
    }
  }
  expect([...seen].sort()).toEqual([...PLAIN].sort());
});

it("nothing is written to the log in another way", () => {
  const others = files.filter((file) =>
    /\bNSLog\(|\bos_log\(|\bsyslog\(/.test(readFileSync(join(NATIVE, file), "utf8")),
  );
  expect(others).toEqual([]);
});
