import { loadTextPairs, textPairSteps } from "@squurl/api/conformance";
import { expect, test } from "vitest";
import { MockLibrary } from "./index.ts";
import { firstMatch, queryWords, snippet, textMatches, words } from "./text-search.ts";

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

test("items.matches lists a text exactly when the search finds the item by one of the words", async () => {
  // fields hold the texts where at least one phrase matched, so the search is asked phrase by
  // phrase (the words of a phrase typed together again, as one run).
  const wrong: string[] = [];
  let agreedFound = 0;
  for (const [n, c] of table.cases.entries()) {
    const app = new MockLibrary({ items: 0 }).connect();
    const call = async (command: string, params: unknown) =>
      (
        (await app.handle({ v: 1, id: "t", command, params } as never)) as {
          result: Record<string, unknown>;
        }
      ).result;
    let id = "";
    const tags: Record<string, string> = {};
    const fill = (v: unknown): unknown =>
      JSON.parse(JSON.stringify(v).replace(/\$\{(\w+)\}/g, (_, k: string) => tags[k] ?? id));
    for (const step of textPairSteps({ about: "", cases: [c] })) {
      if (step.call === "items.trash") continue;
      if (step.call !== "items.query") {
        const result = await call(step.call ?? "", fill(step.params));
        if (step.call === "items.add") id = (result.outcomes as { id: string }[])[0]?.id ?? "";
        for (const name of Object.keys(step.save ?? {}).filter((k) => k.startsWith("tag"))) {
          tags[name] = (result.tag as { id: string }).id;
        }
        continue;
      }
      const text = (step.params as { filter: { text: string } }).filter.text;
      let found = false;
      for (const word of queryWords(text) ?? []) {
        const phrase = word.replaceAll(" ", "");
        if ((await call("items.query", { filter: { text: phrase } })).total === 1) found = true;
      }
      const matched = (await call("items.matches", { text, ids: [id] })).matches as {
        fields: string[];
      }[];
      if ((matched[0]?.fields.length ?? 0) > 0 !== found) wrong.push(`case ${n + 1}: ${text}`);
      if (found) agreedFound++;
    }
  }
  expect(wrong).toEqual([]);
  expect(agreedFound).toBeGreaterThan(100);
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
  expect(words("áb a̅b")).toEqual(["ab", "ab"]);
  // A mark with no letter before it is not read; a lone mark is no word.
  expect(words("\u0301abc \u0301 \u0e48")).toEqual(["abc"]);
  expect(words("")).toEqual([]);
  expect(words("\u{2000b}\u{2000c} a\u{1f600}b")).toEqual(["\u{2000b}", "\u{2000c}", "a", "b"]);
  // Characters typed together are one phrase; a separator starts the next.
  expect(queryWords("東京、大阪 tokyo東京2026")).toEqual(["東 京", "大 阪", "tokyo 東 京 2026"]);
  expect(queryWords("あ".repeat(500))).toEqual([Array(500).fill("あ").join(" ")]);
  // A separator in the item does not part two such characters (answer 6, as FTS5 counts them).
  expect(textMatches(queryWords("京大") ?? [], ["東京、大阪"])).toBe(true);
  expect(textMatches(queryWords("大東") ?? [], ["東京、大阪"])).toBe(false);
  expect(queryWords(undefined)).toBeUndefined();
  expect(queryWords(" \t　\n")).toBeUndefined();
  expect(queryWords("?!.")).toBeNull();
  // The longest text a filter takes, 500 characters, is 250 words: every one is honoured.
  expect(queryWords("a ".repeat(249).concat("b"))).toEqual(["a", "b"]);
  expect(words("x ".repeat(250)).length).toBe(250);
});

test("the snippet keeps whole code points next to emoji, marks and control characters", () => {
  // The same table as the Swift core's ItemMatchesTests.snippetsNextToSpecialCharacters.
  const [y, z] = ["y".repeat(50), "z".repeat(50)];
  const cases: [string, string][] = [
    [`${y} 😀quokka😀${z}`, "😀quokka"],
    [`${y} quokka\u20DD${z}`, "quokka"],
    [`${y} quokka\u0301 ${z}`, "quokka\u0301"],
    [`${y} \u202Equokka\u202C${z}`, "\u202Equokka"],
    [`${y} 👩\u200D👩\u200D👧quokka ${z}`, "👩\u200D👩\u200D👧quokka"],
    [`${y} ab\u0001quokka\u0002 ${z}`, "ab\u0001quokka\u0002"],
  ];
  for (const [text, expected] of cases) {
    const at = firstMatch(queryWords("quokka") ?? [], text);
    expect(at && snippet(text, at)).toBe(expected);
  }
});

test("a word typed in parts is found and highlighted whole", () => {
  // The same table as the Swift core's ItemMatchesTests.partsAreHighlightedWhole.
  const cases: [string, string, number, number][] = [
    ["x が y", "が", 2, 4],
    ["ガイ", "ガ", 0, 2],
    ["한 z", "한", 0, 3],
    ["été", "ete", 0, 4],
  ];
  for (const [text, query, start, end] of cases) {
    const at = firstMatch(queryWords(query) ?? [], text);
    expect([at?.start, at?.end]).toEqual([start, end]);
  }
  // At most 30 marks are composed with one character, Unicode's stream-safe bound: U+3099 is
  // ordered before the grave accents and composed when it is the thirtieth, not the thirty-first.
  const marks = (graves: number) => `か${"̀".repeat(graves)}゙`;
  expect(textMatches(queryWords("が") ?? [], [marks(29)])).toBe(true);
  expect(textMatches(queryWords("が") ?? [], [marks(30)])).toBe(false);
  expect(words("゙")).toEqual([]);
});
