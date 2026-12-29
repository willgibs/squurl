// "Text in Picture" without a browser: the word count, the five-line stop, the languages line,
// the text as shown, and the section's states as the Inspector renders them.
import type { Item, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { imageTextsOf, LibraryStore } from "@squurl/data";
import { ToastProvider } from "@squurl/ui";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InspectorText } from "./InspectorText.tsx";
import {
  languagesLine,
  STOP_LINES,
  saysSomething,
  showAllLabel,
  shownText,
  stopsByLines,
  wordCount,
} from "./imageText.ts";

const BOARD = [
  "HARBOR FESTIVAL",
  "June 12–14",
  "North Quay, Pier 4",
  "Live music, a night market and the boat parade at dusk.",
  "Free entry before 6 pm",
  "SUMMER 2026",
  "harborfestival.example",
].join("\n");

describe("what is worth showing", () => {
  it.each(["Six floors", "Go", "1926", "$ 450", "茶", "ですか", "5 mm"])(
    "%s says something",
    (text) => expect(saysSomething(text)).toBe(true),
  );
  it.each(["0\n2\n3\n5\n10", "7", "A 4", "+ -"])("%j is only figures and marks", (text) =>
    expect(saysSomething(text)).toBe(false),
  );
});

describe("the word count", () => {
  afterEach(() => void vi.restoreAllMocks());
  it("counts English words, numbers among them", () => {
    expect(wordCount("Fridays, 6 pm to midnight")).toBe(5);
    expect(wordCount(BOARD)).toBe(28);
  });
  it("counts Japanese by word, though it has no spaces", () => {
    expect(wordCount("日本語のテキストを数える")).toBe(5);
    expect(wordCount("夜市\nNIGHT MARKET")).toBe(3);
  });
  it("counts nothing in empty or blank text", () => {
    expect(wordCount("")).toBe(0);
    expect(wordCount(" \n\n ")).toBe(0);
    expect(wordCount("— · —")).toBe(0);
  });
  it("counts numbers where the browser does not call one a word, as WebKit does not", () => {
    const { Segmenter } = Intl;
    class AsInWebKit extends Segmenter {
      override segment(text: string): Intl.Segments {
        const found = [...super.segment(text)];
        for (const s of found) if (/^[\p{N}.,]+$/u.test(s.segment)) s.isWordLike = false;
        return found as unknown as Intl.Segments;
      }
    }
    vi.spyOn(Intl, "Segmenter").mockImplementation(AsInWebKit as never);
    expect(wordCount("120\n240\n360\n480\n600\n720")).toBe(6);
    expect(wordCount("Fridays, 6 pm to midnight")).toBe(5);
    expect(wordCount("3.14 €")).toBe(1);
  });
  it("names the count in the link that shows all of it, where there is one", () => {
    expect(showAllLabel(0)).toBe("Show All");
    expect(showAllLabel(31)).toBe("Show All · 31 words");
    expect(showAllLabel(1)).toBe("Show All · 1 word");
    expect(showAllLabel(12_480)).toBe("Show All · 12,480 words");
  });
});

describe("the five-line stop", () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `Line ${i + 1}`).join("\n");
  it(`stops a text of more than ${STOP_LINES} lines`, () => {
    expect(stopsByLines(lines(STOP_LINES))).toBe(false);
    expect(stopsByLines(lines(STOP_LINES + 1))).toBe(true);
    expect(stopsByLines(lines(1))).toBe(false);
  });
});

describe("the languages line", () => {
  const PLENTY = "words enough to tell a language by, ".repeat(4);
  const line = (languages: readonly string[]) => languagesLine(languages, PLENTY);
  it("names two languages or more, in English, as a list", () => {
    expect(line(["ja", "en"])).toBe("Read as Japanese and English");
    expect(line(["fr", "en", "ja"])).toBe("Read as French, English, and Japanese");
  });
  it("says nothing for one language, or none", () => {
    expect(line(["en"])).toBeNull();
    expect(line([])).toBeNull();
    expect(line(["en", "en"])).toBeNull();
  });
  it("leaves out a tag it cannot name", () => {
    expect(line(["e", "xx", "ja"])).toBeNull();
    expect(line(["e", 3 as unknown as string, "ja", "de"])).toBe("Read as Japanese and German");
  });
  // Each with the two languages the recognizer answered for it (macOS 26).
  it("does not state a guess made from a label's few words", () => {
    for (const [text, languages] of [
      ["MERIDIAN OPTIK\n50mm 1:1.2\nASPHERICAL", ["tr", "da"]],
      ["aranca\nBLOOD ORANGE SODA\n330 ML", ["tr", "id"]],
      ["Slow Machines\nTIDAL ROOM", ["en", "id"]],
      ["halo\npeptide serum\nhyaluronic acid 2%\nniacinamide 30 ml", ["tr", "pl"]],
      ["NORDISK FILM\nJOHAN ALDEN\nMARIA LINDQVIST\nERIK SANDBERG", ["sv", "nb"]],
      ["서울역\nSEOUL STATION\nEXIT 3", ["id", "en"]],
      [
        "9:41 · 21.5 · 1234567890 · 1234567890 · 1234567890 · 1234567890 · 1234567890",
        ["pl", "tr"],
      ],
    ] as const)
      expect(languagesLine(languages, text)).toBeNull();
  });
  it("needs far fewer characters of Japanese or Chinese", () => {
    expect(languagesLine(["ja", "en"], "本日は閉店しました。またのご来店を OPEN")).not.toBeNull();
    expect(languagesLine(["zh-Hans", "en"], "营业时间每天上午九点到晚上十点")).not.toBeNull();
    expect(languagesLine(["ja", "en"], "営業中 OPEN")).toBeNull();
  });
});

describe("the text as shown", () => {
  it("keeps its line breaks and drops control and direction characters", () => {
    expect(shownText("OPEN\r\nSTUDIO\rKiln yard\u2028Doors")).toBe(
      "OPEN\nSTUDIO\nKiln yard\nDoors",
    );
    expect(shownText("\u202Egnp.exe\u0007 a\u200Bb\u0000 \u001B[31m")).toBe("gnp.exe ab [31m");
    expect(shownText("\n\n<b>bold</b>  and\ttabs\n\n")).toBe("<b>bold</b> and tabs");
  });
});

// The section as the Inspector renders it, from a store that has read the item's text.
const item = (extra: Partial<Item>): Item =>
  ({
    id: "itm_01" as ItemID,
    kind: "image",
    width: 10,
    height: 10,
    tags: [],
    collectionIds: [],
    ...extra,
  }) as unknown as Item;

async function render(it: Item, text?: string): Promise<string> {
  const client = {
    subscribe: () => () => {},
    call: async () => ({
      texts: text ? [{ id: it.id, text, truncated: false, languages: ["en"] }] : [],
      pending: [],
      none: text ? [] : [it.id],
      missing: [],
    }),
  } as unknown as CoreClient;
  const library = new LibraryStore(client);
  await imageTextsOf(library).load([it.id]);
  return renderToStaticMarkup(
    createElement(ToastProvider, null, createElement(InspectorText, { item: it, library })),
  );
}

describe("the section", () => {
  const done = (text: string) => item({ analysis: "done", imageTextLength: text.length });
  it("stops after five lines with Show all and the whole text's count", async () => {
    const html = await render(done(BOARD), BOARD);
    expect(html).toContain("Text in Picture");
    expect(html).toContain("Show All · 28 words");
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("harborfestival.example</p>");
  });
  it("shows a text of five lines or fewer whole", async () => {
    const three = BOARD.split("\n").slice(0, 3).join("\n");
    const html = await render(done(three), three);
    expect(html).toContain("North Quay, Pier 4</p>");
    expect(html).not.toContain("Show All");
  });
  it("is left out until text has been found: no line while a picture is read", async () => {
    expect(await render(item({ analysis: "pending" }))).toBe("");
    expect(await render(item({ analysis: "pending", kind: "video" }))).toBe("");
    expect(await render(item({ analysis: "done", imageTextLength: 0 }))).toBe("");
    expect(await render(item({ analysis: "failed" }))).toBe("");
    expect(await render(item({}))).toBe("");
  });
  it("shows markup in the text as text", async () => {
    const html = await render(done("<b>bold</b>"), "<b>bold</b>");
    expect(html).toContain("&lt;b&gt;bold&lt;/b&gt;");
    expect(html).not.toContain("<b>");
  });
});

// Text from outside, and tags from a core that does not keep to the contract (review of lane CB3).
describe("hostile text and tags", () => {
  const done = (text: string) => item({ analysis: "done", imageTextLength: text.length });
  it("leaves the section out when nothing is left to show once cleaned", async () => {
    for (const blank of ["   ", "\n\n \n", " \u200B\n\u0007\n\u202E\u2066 \u2069", "\r\n\t"])
      expect(await render(done(blank), blank)).toBe("");
  });
  it("keeps markup, scripts, addresses and Markdown as plain text", async () => {
    const odd = [
      "<script>alert(1)</script>",
      "javascript:alert(1)",
      "https://example.com/a?b=c",
      "**bold** [link](https://example.com)",
      '<img src=x onerror="alert(1)">',
    ].join("\n");
    expect(shownText(odd)).toBe(odd);
    const html = await render(done(odd), odd);
    expect(html).not.toMatch(/<(script|img|a|b|strong)[\s>]/);
    expect(html).not.toContain("href");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });
  it("drops direction controls and keeps right-to-left lines as they are", () => {
    const controls = "\u202A\u202B\u202C\u202D\u202E\u2066\u2067\u2068\u2069\u200E\u200F\u061C";
    expect(shownText(`${controls}Copy${controls}\nمرحبا بالعالم\nשלום עולם`)).toBe(
      "Copy\nمرحبا بالعالم\nשלום עולם",
    );
  });
  it("keeps a whole 20,000 code point text, and a 5,000 character word, on their lines", () => {
    const long = Array.from({ length: 400 }, (_, i) => `line ${i} ${"word ".repeat(9)}`.trim());
    const text = Array.from(long.join("\n")).slice(0, 20_000).join("");
    expect(shownText(text).split("\n")).toHaveLength(text.split("\n").length);
    const word = "W".repeat(5_000);
    expect(shownText(word)).toBe(word);
    expect(wordCount(word)).toBe(1);
  });
  it("names languages without throwing whatever the tags are", () => {
    const odd = ["und", "x-private", "e", "en_US", "a".repeat(35), "a".repeat(5_000), "123"];
    const text = "a".repeat(200);
    expect(() => languagesLine(odd, text)).not.toThrow();
    const twenty = ["ja", "en", "fr", "de", "it", "es", "pt", "nl", "sv", "da"];
    const line = languagesLine([...twenty, ...twenty], text);
    expect(line).toBe(
      "Read as Japanese, English, French, German, Italian, Spanish, Portuguese, Dutch, Swedish, and Danish",
    );
  });
});
