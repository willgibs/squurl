// The places the Chrome Web Store's id will go (apps/extension/README.md, "When the store has given
// the id"). None holds one today; once any does, all three must hold the same, well formed.
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

/** The string literals of the first line that holds `marker`. */
function literals(source: string, marker: string): string[] {
  const line = source.split("\n").find((l) => l.includes(marker));
  // A place that moved must be found again here, never read as holding no id.
  expect(line, marker).toBeDefined();
  return [...(line ?? "").matchAll(/"([^"]*)"/g)].map((m) => m[1] ?? "");
}

/** The last part of an address's path: where the store's address carries the id. */
function idFromAddress(url: string): string {
  return (
    url
      .replace(/[?#].*$/, "")
      .replace(/\/+$/, "")
      .split("/")
      .pop() ?? ""
  );
}

/** The ids each place holds: Swift's `releaseIDs` lists, and the end of the store's address. */
function places(): Record<string, string[]> {
  return {
    "BrowserExtension.swift": literals(
      read("../../../native/Sources/SquurlShell/Service/BrowserExtension.swift"),
      "static let releaseIDs",
    ),
    "HostConfig.swift": literals(
      read("../../../native/Sources/SquurlNativeHost/HostConfig.swift"),
      "static let releaseIDs",
    ),
    "site.config.ts": literals(
      read("../../site/src/site.config.ts"),
      "export const CHROME_STORE_URL",
    ).map(idFromAddress),
  };
}

/** Problems with the ids the three places hold; none when no place holds one. */
export function storeIdProblems(held: Record<string, string[]>): string[] {
  const problems: string[] = [];
  for (const [place, ids] of Object.entries(held)) {
    for (const id of ids) {
      if (!/^[a-p]{32}$/.test(id)) {
        problems.push(`The store's id must be 32 letters a to p; ${place} holds ${id}.`);
      }
    }
  }
  const lists = Object.values(held).map((ids) => (ids.length === 0 ? "none" : ids.join(" and ")));
  if (lists.some((l) => l !== "none") && new Set(lists).size > 1) {
    problems.push(
      `The store's id must be the same in BrowserExtension.swift, HostConfig.swift and site.config.ts; they hold ${lists.join(", ")}.`,
    );
  }
  return problems;
}

describe("the store's id", () => {
  test("the app, the native host and the site agree", () => {
    expect(storeIdProblems(places())).toEqual([]);
  });

  test("three agreeing ids pass, two that disagree or one malformed fail", () => {
    const a = "abcdefghijklmnopabcdefghijklmnop";
    const b = "ponmlkjihgfedcbaponmlkjihgfedcba";
    const held = (x: string[], y: string[], z: string[]) => ({
      "BrowserExtension.swift": x,
      "HostConfig.swift": y,
      "site.config.ts": z,
    });
    expect(storeIdProblems(held([], [], []))).toEqual([]);
    expect(storeIdProblems(held([a], [a], [a]))).toEqual([]);
    expect(storeIdProblems(held([a], [b], [a]))).toEqual([
      `The store's id must be the same in BrowserExtension.swift, HostConfig.swift and site.config.ts; they hold ${a}, ${b}, ${a}.`,
    ]);
    expect(storeIdProblems(held([a], [], []))).toEqual([
      `The store's id must be the same in BrowserExtension.swift, HostConfig.swift and site.config.ts; they hold ${a}, none, none.`,
    ]);
    expect(storeIdProblems(held(["ABC"], ["ABC"], ["ABC"]))).toHaveLength(3);
  });

  test("the store's address ends in the id", () => {
    const source = `export const CHROME_STORE_URL = "https://store.example.org/detail/squurl/abcdefghijklmnopabcdefghijklmnop/?hl=en";`;
    expect(literals(source, "export const CHROME_STORE_URL").map(idFromAddress)).toEqual([
      "abcdefghijklmnopabcdefghijklmnop",
    ]);
    const today =
      "export const CHROME_STORE_URL: string | null = process.env.SQUURL_CHROME_STORE_URL || null;";
    expect(literals(today, "export const CHROME_STORE_URL")).toEqual([]);
  });
});
