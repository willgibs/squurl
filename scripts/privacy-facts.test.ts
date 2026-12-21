// docs/privacy-facts.md says how Squurl can reach a network, and the site's privacy page is
// written from it. This holds the page to the code: every name it cites is declared in the file
// cited beside it, and every file that can reach a network is cited.
//
// A citation is a list of names and a path, each in backticks: `A.b` and `c` in `path/to/File.swift`.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const root = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const page = read("docs/privacy-facts.md");
const tracked = (...paths: string[]) =>
  execFileSync("git", ["ls-files", ...paths], { cwd: root, encoding: "utf8" })
    .split("\n")
    .filter((f) => f !== "");

const NAME = "`[A-Za-z_][\\w.]*`";
const CITATION = new RegExp(`((?:${NAME}(?:, | and ))*${NAME}) in \`([\\w./+-]+/[\\w.+-]+)\``, "g");

const citations = [...page.matchAll(CITATION)].flatMap(([, names = "", path = ""]) =>
  [...names.matchAll(/`([^`]+)`/g)].map(([, name = ""]) => ({ name, path })),
);

/** Whether `name` is declared (not only mentioned) in the text of a Swift, TypeScript or plist file. */
function declares(text: string, name: string, path: string): boolean {
  if (path.endsWith(".plist")) return text.includes(`<key>${name}</key>`);
  const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
  const swift = path.endsWith(".swift");
  return name.split(".").every((part, i, all) => {
    const owner = i < all.length - 1;
    const kinds = swift
      ? owner
        ? "class|struct|enum|actor|protocol|extension"
        : "class|struct|enum|actor|protocol|func|var|let|case"
      : "class|function|const|let|interface|type";
    if (new RegExp(`\\b(?:${kinds}) ${part}\\b`).test(code)) return true;
    // A TypeScript method: its name, its parameters, and a body.
    return !swift && !owner && new RegExp(`^\\s+(?:async )?${part}\\(.*\\{$`, "m").test(code);
  });
}

describe("docs/privacy-facts.md", () => {
  it("cites code in every fact that rests on it", () => {
    const facts = page.split("\n").filter((line) => line.includes("Code: "));
    expect(facts.length).toBeGreaterThan(10);
    for (const fact of facts) {
      const code = fact.slice(fact.indexOf("Code: "));
      // Every path in the sentence belongs to a citation the reader above understood.
      const paths = [...code.matchAll(/`([\w./+-]+\/[\w.+-]+)`/g)].map(([, path]) => path);
      const cited = [...code.matchAll(CITATION)].map(([, , path]) => path);
      expect(cited.length, fact).toBeGreaterThan(0);
      expect(cited, fact).toEqual(paths);
    }
  });

  it.each(citations)("$name is in $path", ({ name, path }) => {
    expect(declares(read(path), name, path)).toBe(true);
  });

  it("cites every file that can reach a network, or ask macOS to", () => {
    const swift =
      /\bNW(?:Connection|Listener|Browser)\(|\bURLSession\b|\bNSURLConnection\b|\bgetaddrinfo\(|\bSPU(?:Standard)?Updater(?:Controller)?\(|\bNSWorkspace\.shared\.open\(|\bstartDownloadingUbiquitousItem\b|\bNSSharingService(?:Picker)?\(|\bLPMetadataProvider\b|\bCKContainer\b/;
    const script =
      /\bfetch\((?!\))|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b|\bsendBeacon\b|\bsendNativeMessage\b/;
    const cited = new Set(citations.map((c) => c.path));
    const found = [
      ...tracked("native/Sources", "native/App/Sources")
        .filter((f) => f.endsWith(".swift"))
        .map((f) => [f, swift] as const),
      ...tracked("packages/*/src", "apps/mac-ui/src", "apps/extension/src")
        .filter((f) => /\.tsx?$/.test(f) && !/\.(test|stories)\./.test(f))
        .map((f) => [f, script] as const),
    ].filter(([f, api]) =>
      api.test(
        read(f)
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/(^|\s)\/\/.*$/gm, "$1"),
      ),
    );
    expect(found.length).toBeGreaterThan(5);
    expect(found.map(([f]) => f).filter((f) => !cited.has(f))).toEqual([]);
  });

  it("names the update framework's version that ships", () => {
    const [, version] =
      /sparkle-project\/Sparkle", exact: "([\d.]+)"/.exec(read("native/Package.swift")) ?? [];
    expect(version).toBeDefined();
    const said = [...page.matchAll(/Sparkle(?:\/|\]\([^)]*\) )([\d.]*\d)/g)].map(([, v]) => v);
    expect(said).toEqual([version, version]);
  });

  it("tells a declaration from a mention", () => {
    const text =
      "// func gone()\nstruct Core {\n    func download(_ x: Int) {}\n}\nlet a = other()";
    expect(declares(text, "Core.download", "a.swift")).toBe(true);
    expect(declares(text, "Core.gone", "a.swift")).toBe(false);
    expect(declares(text, "other", "a.swift")).toBe(false);
    expect(declares("class Loop {\n  async open(a: string) {\n", "Loop.open", "a.ts")).toBe(true);
    expect(declares("class Loop {\n  start() {\n    x.open(a);\n", "Loop.open", "a.ts")).toBe(
      false,
    );
  });
});
