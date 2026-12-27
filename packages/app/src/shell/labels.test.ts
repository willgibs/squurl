import type { Item } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import { cardText, oneLine } from "./cardWords.tsx";
import { pageText } from "./focusPage.ts";
import cases from "./item-names.json";
import { cleanName, itemLabel, itemName, LABEL_MAX, spoken, spokenLabel } from "./labels.ts";
import { saidAfterName } from "./source.ts";

const base = {
  id: "itm_01",
  kind: "image",
  width: 10,
  height: 10,
  addedAt: "2026-03-04T12:00:00.000Z",
  updatedAt: "2026-03-04T12:00:00.000Z",
  viewCount: 0,
  rev: 1,
  tags: [],
  collectionIds: [],
} as unknown as Item;

const BY = ", described by \u2068Claude Code\u2069";

describe("what is heard of a picture that is described", () => {
  const told = (words: string, over: object = {}) =>
    ({
      ...base,
      fileName: "Screenshot 2026-03-04 at 12.00.00.png",
      sourceUrl: "https://example.com/a",
      description: { words, origin: "agent", madeBy: { clientName: "Claude Code" } },
      ...over,
    }) as unknown as Item;

  it("is said to be of the picture, and never stands in for a title", () => {
    const lamp = told("A round paper lantern over a table.");
    expect(spoken(lamp)).toEqual({
      name: `Picture: A round paper lantern over a table${BY}`,
      rest: "",
    });
    expect(saidAfterName(lamp)).toBe("example.com");
    // On the screen it keeps the name it has.
    expect(itemName(lamp)).toBe("Screenshot 2026-03-04 at 12.00.00.png");
    const titled = told("A round paper lantern.", { title: "Lantern" });
    expect(spoken(titled).name).toBe("Lantern");
    expect(saidAfterName(titled)).toBe(`example.com. A round paper lantern${BY}`);
    expect(spoken(told("A wave.", { kind: "video" })).name).toBe(`Video: A wave${BY}`);
  });

  it("leaves a link and a file the name they are known by", () => {
    const link = told("A page about ferns.", { kind: "url", url: "https://example.com/ferns" });
    expect(spoken(link).name).toBe("example.com/ferns");
    // Its name has the site already.
    expect(saidAfterName(link)).toBe(`A page about ferns${BY}`);
  });

  it("ends a long one with a word, and says the rest after it", () => {
    const words = `${"lantern ".repeat(20)}end`;
    const { name, rest } = spoken(told(words));
    expect(name).toBe(`Picture: ${"lantern ".repeat(15).trim()}…`);
    expect(rest).toBe(`${"lantern ".repeat(5)}end${BY}`);
    // Where nothing is said after it, the name says whose the words are.
    expect(spokenLabel(told(words))).toBe(`${name}${BY}`);
    expect(spoken(told("灯".repeat(150))).name).toBe(`Picture: ${"灯".repeat(LABEL_MAX)}…`);
  });

  it("says at its end whose words they are, and nothing of the person's own", () => {
    const by = (over: object) =>
      spokenLabel(told("A wave.", { description: { words: "A wave.", ...over } }));
    expect(by({ origin: "user", madeBy: {} })).toBe("Picture: A wave.");
    expect(by({ origin: "auto", madeBy: {} })).toBe("Picture: A wave, described by this Mac");
    expect(by({ origin: "sender", madeBy: {} })).toBe("Picture: A wave, described by the sender");
    // An app that calls itself what a person is called is said to be one.
    expect(by({ origin: "agent", madeBy: { clientName: "You" } })).toMatch(
      /^Picture: A wave, described by an app called .You.$/,
    );
    expect(by({ origin: "agent", madeBy: {} })).toMatch(/, described by .Unnamed app.$/);
  });

  it("is cleaned, and says nothing where nothing is left", () => {
    expect(spoken(told("A\u202e lamp")).name).toBe(`Picture: A lamp${BY}`);
    expect(spoken(told("\u200b")).name).toBe("Screenshot 2026-03-04 at 12.00.00.png");
  });
});

describe("itemLabel", () => {
  it("names a link or a post with no title by its address, a titled one by its title", () => {
    const url = "https://www.example.com/type-specimens?ref=1";
    const link = { ...base, kind: "url", url, sourceUrl: url } as Item;
    expect(itemLabel(link)).toBe("example.com/type-specimens");
    expect(itemLabel({ ...link, kind: "post" } as Item)).toBe("example.com/type-specimens");
    expect(itemLabel({ ...link, title: "Type specimens" } as Item)).toBe("Type specimens");
    // The page it was found on is not the link's name: its address is, as its card shows it.
    expect(itemLabel({ ...link, sourceTitle: "Specimens" } as Item)).toBe(
      "example.com/type-specimens",
    );
  });

  it("prefers the title, then the source page, then the file name", () => {
    expect(itemLabel({ ...base, title: " Poster ", sourceTitle: "Page" })).toBe("Poster");
    expect(itemLabel({ ...base, sourceTitle: "Page", fileName: "a.png" })).toBe("Page");
    expect(itemLabel({ ...base, fileName: "moodboard.png" })).toBe("moodboard.png");
  });

  it("never names an item by a hash or an id", () => {
    const hashed = { ...base, fileName: "9f86d081884c7d659a2feaa0c55ad015.png" };
    expect(itemLabel(hashed)).not.toContain("9f86d");
    expect(itemLabel(hashed)).toMatch(/^Image, added /);
    expect(itemLabel({ ...base, fileName: "3f2504e0-4f89-11d3-9a0c-0305e82c3301" })).toMatch(
      /^Image, added /,
    );
    expect(itemLabel(base)).not.toContain("itm_01");
  });

  it("uses the first line of a note, shortened", () => {
    const note = { ...base, kind: "note" as const, note: `${"x".repeat(100)}\nsecond` };
    const label = itemLabel(note);
    expect(label).toHaveLength(80);
    expect(label.endsWith("\u2026")).toBe(true);
    expect(itemLabel({ ...base, kind: "note", note: "Call back\nlater" })).toBe("Call back");
  });

  it("cleans untrusted text: controls, bidirectional overrides, invisible characters", () => {
    expect(itemLabel({ ...base, title: "Line\none\ttab\u0007bell" })).toBe("Line one tabbell");
    // A right-to-left override would read "Opened ..." backwards around it.
    expect(itemLabel({ ...base, title: "\u202egnp.exe\u202c poster" })).toBe("gnp.exe poster");
    expect(itemLabel({ ...base, title: "a\u200bb\u2066c\u2069\ufeff" })).toBe("abc");
    // Only invisible characters is no title at all.
    expect(itemLabel({ ...base, title: "\u200b\u202e ", sourceTitle: "Page" })).toBe("Page");
    // Markup stays text.
    expect(itemLabel({ ...base, title: "<img src=x onerror=alert(1)>" })).toBe(
      "<img src=x onerror=alert(1)>",
    );
  });

  it("caps a long name by visible character without splitting an emoji", () => {
    const long = itemLabel({ ...base, title: "🐿\ufe0f".repeat(400) });
    expect(Array.from(new Intl.Segmenter().segment(long)).length).toBeLessThanOrEqual(LABEL_MAX);
    expect(long.endsWith("\u2026")).toBe(true);
    expect(long).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/);
    expect(cleanName("x".repeat(500))).toHaveLength(LABEL_MAX);
    expect(cleanName(undefined)).toBe("");
  });

  it("works a name out once per record", () => {
    const item = { ...base, title: "Once" };
    expect(itemLabel(item)).toBe(itemLabel(item));
    expect(itemLabel({ ...item, title: "Twice" })).toBe("Twice");
  });

  it("falls back to the kind and the day it was added", () => {
    expect(itemLabel({ ...base, kind: "video" })).toMatch(/^Video, added .*2026/);
    expect(itemLabel({ ...base, kind: "url", addedAt: "nonsense" } as Item)).toBe("Link");
  });
});

describe("itemName, the one display name (lane IN1)", () => {
  const url = "https://www.example.org/notes/grids-and-margins";
  const link = { ...base, kind: "url", url, sourceUrl: url, sourceTitle: "Reading list" } as Item;
  const pdf = {
    ...base,
    kind: "file",
    mime: "application/pdf",
    fileName: "Spring poster brief.pdf",
    sourceTitle: "Briefs",
  } as Item;
  const note = { ...base, kind: "note", note: "\n  Warmer red\nbrick to vermilion" } as Item;

  it("names a nameless link, PDF, file and note as their cards and pages do", () => {
    expect(itemName(link)).toBe("example.org/notes/grids-and-margins");
    expect(itemName(pdf)).toBe("Spring poster brief.pdf");
    expect(itemName({ ...pdf, mime: "application/zip", fileName: "fonts.zip" })).toBe("fonts.zip");
    expect(itemName({ ...pdf, kind: "video", fileName: "reel.mov" })).toBe("reel.mov");
    expect(itemName(note)).toBe("Warmer red");
    for (const item of [link, pdf]) {
      const card = cardText(item);
      expect(card && oneLine(card)).toBe(itemName(item));
      const page = pageText(item);
      expect(
        page?.kind === "link" ? page.parts.join("/") : page?.kind === "file" ? page.name : "",
      ).toBe(itemName(item));
    }
  });

  it("names a note by its first sentence, so it reads as a title", () => {
    const named = (text: string) => itemName({ ...base, kind: "note", note: text } as Item);
    expect(named("Kerning notes: tighten the wordmark at small sizes.")).toBe("Kerning notes");
    expect(named("Ask the printer for the uncoated stock samples.")).toBe(
      "Ask the printer for the uncoated stock samples",
    );
    // A stop that ends no sentence (an address, a time, a short abbreviation) stays.
    expect(named("https://example.com/a: the reference")).toBe("https://example.com/a");
    expect(named("Meet at 10:30 by the press")).toBe("Meet at 10:30 by the press");
    expect(named("e.g. a warmer red for the poster. Then")).toBe(
      "e.g. a warmer red for the poster",
    );
  });

  it("puts a title first for every kind, the card included", () => {
    for (const item of [link, pdf, note]) {
      const titled = { ...item, title: "Spring poster" };
      expect(itemName(titled)).toBe("Spring poster");
      expect(itemLabel(titled)).toBe("Spring poster");
    }
    const card = cardText({ ...pdf, title: "Spring poster" });
    expect(card && oneLine(card)).toBe("Spring poster");
  });

  it("names a picture by the page it came from, then its file name", () => {
    expect(itemName({ ...base, sourceTitle: "Studio", fileName: "a.png" })).toBe("Studio");
    expect(itemName({ ...base, fileName: "moodboard.png" })).toBe("moodboard.png");
  });

  it("is empty when nothing names the item, so a place can say Untitled", () => {
    expect(itemName(base)).toBe("");
    expect(itemName({ ...base, fileName: "9f86d081884c7d659a2feaa0c55ad015.png" })).toBe("");
    expect(itemName({ ...base, kind: "note", note: "  \n " } as Item)).toBe("");
    expect(itemName({ ...base, kind: "url" } as Item)).toBe("");
    // A picture's note is about it, not its name.
    expect(itemName({ ...base, note: "Great kerning" })).toBe("");
  });

  it("keeps a long name whole for the place to cut", () => {
    const long = "a".repeat(400);
    expect(itemName({ ...base, title: long })).toBe(long);
    expect([...itemLabel({ ...base, title: long })].length).toBeLessThanOrEqual(LABEL_MAX);
  });
});

describe("itemName, as an agent gets it too", () => {
  // The same cases run in native/Tests/SquurlMCPTests/ItemNameTests.swift against the MCP rule.
  it.each(cases.cases)("$why", ({ item, name }) => {
    expect(itemName(item as unknown as Item)).toBe(name);
  });
});
