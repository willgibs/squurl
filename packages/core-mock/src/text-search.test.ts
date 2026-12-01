import { loadTextPairs, textPairSteps } from "@squurl/api/conformance";
import { expect, test } from "vitest";
import { MockLibrary } from "./index.ts";
import { queryWords, words } from "./text-search.ts";

// filter.text as both cores share it (conformance scenario 39). The Swift store's TextSearchTests
// read the same table. Unlike the scenario, this reports every query that disagrees.
const table = loadTextPairs();

test("text search finds what the shared table says", async () => {
  const wrong: string[] = [];
  for (const [n, c] of table.cases.entries()) {
    const app = new MockLibrary({ items: 0 }).connect();
    const vars: Record<string, string> = {};
    const fill = (v: unknown): unknown =>
      JSON.parse(JSON.stringify(v).replace(/\$\{(\w+)\}/g, (_, k: string) => vars[k] ?? ""));
    for (const step of textPairSteps({ about: "", cases: [c] })) {
      const reply = (await app.handle({
        v: 1,
        id: "t",
        command: step.call,
        params: fill(step.params),
      } as never)) as { status: string; result?: Record<string, unknown> };
      expect(reply.status, `case ${n + 1}: ${step.call}`).toBe("ok");
      for (const [name, path] of Object.entries(step.save ?? {})) {
        vars[name] = path
          .split(".")
          .slice(1)
          .reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], reply.result) as string;
      }
      const want = (step.expect?.result as { total?: number } | undefined)?.total;
      if (step.call === "items.query" && reply.result?.total !== want) wrong.push(step.note ?? "");
    }
  }
  expect(table.cases.length).toBeGreaterThan(10);
  expect(wrong).toEqual([]);
});

test("edges of the word rule", () => {
  expect(words("Ærø Straße ΟΔΟΣ µ ſ İstanbul")).toEqual([
    "ærø",
    "straße",
    "οδοσ",
    "μ",
    "s",
    "istanbul",
  ]);
  expect(words("Łódź đ ǖ")).toEqual(["łodz", "đ", "u"]);
  expect(words("áb a̅b")).toEqual(["ab", "a", "b"]);
  expect(queryWords(undefined)).toBeUndefined();
  expect(queryWords(" \t　\n")).toBeUndefined();
  expect(queryWords("?!.")).toBeNull();
  // The longest text a filter takes, 500 characters, is 250 words: every one is honoured.
  expect(queryWords("a ".repeat(249).concat("b"))).toEqual(["a", "b"]);
  expect(words("x ".repeat(250)).length).toBe(250);
});
