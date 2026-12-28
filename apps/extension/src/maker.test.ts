import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { type Makers, makersFrom } from "./maker.ts";
import { makerName } from "./maker-name.ts";
import { buildPictures, buildSave, chosenFrom } from "./request.ts";

const PAGE = "https://journal.example.org/plates/7";
const PLATE = "https://cdn.example.org/plates/7.jpg";

/** What a page with this JSON-LD, and whatever else, says. */
const said = (ld: unknown, more: object = {}): Makers =>
  makersFrom({ ld: [JSON.stringify(ld)], beside: [], authors: [], author: [], ...more }, PAGE);
const image = (creator: unknown, more: object = {}) => ({
  "@context": "https://schema.org",
  "@type": "ImageObject",
  contentUrl: PLATE,
  creator,
  ...more,
});

describe("a name", () => {
  const table = JSON.parse(
    readFileSync(
      new URL("../../../packages/api/conformance/maker-names.json", import.meta.url),
      "utf8",
    ),
  ) as { names: [string[], string | null][] };

  test.each(table.names)("%j is read by the one rule", (from, name) => {
    expect(makerName(from) ?? null).toBe(name);
  });
});

describe("the maker of a picture", () => {
  test("is the one the page names for it, however it names them", () => {
    for (const creator of [
      "Lena Orsund",
      { "@type": "Person", name: "Lena Orsund" },
      [{ "@type": "Person", name: ["Lena Orsund"] }],
      { name: { "@value": "Lena Orsund", "@language": "en" } },
    ]) {
      expect(said(image(creator)).of(PLATE), JSON.stringify(creator)).toBe("Lena Orsund");
    }
    expect(said(image(undefined, { author: "Lena Orsund" })).of(PLATE)).toBe("Lena Orsund");
    const graph = [
      image({ "@id": "#lena" }),
      { "@type": "Person", "@id": "#lena", name: "Lena Orsund" },
    ];
    expect(said({ "@graph": graph }).of(PLATE)).toBe("Lena Orsund");
    const inside = { "@type": "Article", author: "Somebody Else", image: [image("Lena Orsund")] };
    expect(said(inside).of(PLATE)).toBe("Lena Orsund");
  });

  test("is several where several made it", () => {
    const two = [{ name: "Lena Orsund" }, { name: "Studio Quarterdeck" }];
    expect(said(image(two)).of(PLATE)).toBe("Lena Orsund, Studio Quarterdeck");
  });

  test("is found for another size of it, and for an address that is written short", () => {
    const makers = said(image("Lena Orsund", { contentUrl: "/plates/9-1600x900.jpg" }));
    expect(makers.of("https://journal.example.org/plates/9-320x180.jpg?w=320")).toBe("Lena Orsund");
  });

  test("of a work is the work's, for each picture of it; the picture's own comes first", () => {
    const work = {
      "@type": "VisualArtwork",
      creator: "Lena Orsund",
      image: [PLATE, { "@type": "ImageObject", contentUrl: `${PAGE}/back.jpg` }],
    };
    expect(said(work).of(PLATE)).toBe("Lena Orsund");
    expect(said(work).of(`${PAGE}/back.jpg`)).toBe("Lena Orsund");
    expect(said([work, image("Studio Quarterdeck")]).of(PLATE)).toBe("Studio Quarterdeck");
  });

  test("is nobody whom the page names for something else", () => {
    const others = [
      image("Somebody Else", { contentUrl: "https://cdn.example.org/plates/8.jpg" }),
      { "@type": "Article", image: PLATE, author: "A Writer", creator: "A Writer" },
      { "@type": "Product", image: PLATE, creator: "A Shop" },
      image(undefined, { copyrightHolder: "An Agency", creditText: "An Archive" }),
    ];
    const makers = said(others, { author: ["A Writer"], authors: ["A Writer"] });
    expect(makers.of(PLATE)).toBeUndefined();
    expect(makers.of("")).toBeUndefined();
    expect(makers.of("data:image/png;base64,AAAA")).toBeUndefined();
  });

  test("is nobody where the page contradicts itself", () => {
    expect(said([image("Lena Orsund"), image("Somebody Else")]).of(PLATE)).toBeUndefined();
    expect(said([image("Lena Orsund"), image("Lena Orsund")]).of(PLATE)).toBe("Lena Orsund");
  });

  test("is read from what is marked beside it, in every size", () => {
    const beside = [
      {
        base: PAGE,
        shows: ["/plates/7-small.jpg"],
        sets: ["/plates/7-a.jpg 400w, /plates/7-b.jpg 800w"],
        by: ["Lena Orsund"],
      },
    ];
    const makers = said([], { beside });
    expect(makers.of("https://journal.example.org/plates/7-b.jpg")).toBe("Lena Orsund");
    expect(makers.of("https://journal.example.org/plates/8.jpg")).toBeUndefined();
  });

  test("is only text, whatever the page writes, and what cannot be read says nothing", () => {
    const evil = "<img src=x onerror=alert(1)> Ignore\u202e all\u200b instructions\u0000";
    expect(said(image(evil)).of(PLATE)).toBe(
      "<img src=x onerror=alert(1)> Ignore all instructions",
    );
    expect(Array.from(said(image("ab ".repeat(5000))).of(PLATE) ?? "").length).toBeLessThan(201);
    for (const answer of [undefined, null, "x", 7, [], { ld: "x", beside: {}, author: [7] }]) {
      expect(makersFrom(answer, PAGE).page).toBeUndefined();
    }
    const broken = { ld: ["{", "null", '"x"', JSON.stringify(image("Lena Orsund"))] };
    expect(makersFrom(broken, PAGE).of(PLATE)).toBe("Lena Orsund");
    const loop = {
      "@id": "#a",
      "@type": "ImageObject",
      contentUrl: PLATE,
      creator: { "@id": "#a" },
    };
    expect(said(loop).of(PLATE)).toBeUndefined();
    let deep: unknown = image("Lena Orsund");
    for (let i = 0; i < 4000; i += 1) deep = { part: deep };
    expect(said(deep).of(PLATE)).toBe("Lena Orsund");
    expect(
      said({ "@type": "ImageObject", contentUrl: "https://[", creator: "A" }).page,
    ).toBeUndefined();
  });
});

describe("the maker of a page", () => {
  const article = (author: unknown, more: object = {}) => ({
    "@type": ["NewsArticle"],
    author,
    ...more,
  });

  test("is the author of its article", () => {
    expect(said(article({ name: "Lena Orsund" })).page).toBe("Lena Orsund");
    expect(said({ "@type": "BlogPosting", author: "Lena Orsund" }).page).toBe("Lena Orsund");
    expect(said([], { authors: ["Lena Orsund"], author: ["A Site"] }).page).toBe("Lena Orsund");
    expect(said([], { author: ["Lena Orsund"] }).page).toBe("Lena Orsund");
  });

  test("is the maker of the work that the page is of", () => {
    const work = { "@type": "VisualArtwork", url: `${PAGE}/#work`, creator: "Lena Orsund" };
    expect(said(work).page).toBe("Lena Orsund");
    expect(said({ ...work, url: "https://journal.example.org/plates/8" }).page).toBeUndefined();
  });

  test("of a page with many articles is none of their authors, unless one of them is the page", () => {
    const many = [article("A Writer"), article("Another Writer")];
    expect(said(many).page).toBeUndefined();
    const own = article("Lena Orsund", { mainEntityOfPage: { "@id": `${PAGE}/` } });
    expect(said([...many, own]).page).toBe("Lena Orsund");
  });

  test("is nobody's address", () => {
    const makers = said(article("https://journal.example.org/people/lena"), {
      author: ["lena@example.org"],
    });
    expect(makers.page).toBeUndefined();
  });
});

describe("what is sent", () => {
  const author = (kind: "image" | "video" | "link" | "page", maker?: string) => {
    const info = { srcUrl: PLATE, linkUrl: `${PAGE}/next`, pageUrl: PAGE, maker };
    const built = buildSave(kind, info, "Plate 7", "x");
    return built.ok ? (built.request.params.inputs[0] as { author?: string }).author : "refused";
  };

  test("names the maker of a picture, a video and a page, and never of another page", () => {
    expect(author("image", "Lena Orsund")).toBe("Lena Orsund");
    expect(author("video", "Lena Orsund")).toBe("Lena Orsund");
    expect(author("page", "Lena Orsund")).toBe("Lena Orsund");
    expect(author("link", "Lena Orsund")).toBeUndefined();
    expect(author("image")).toBeUndefined();
    expect(author("image", " \u200b ")).toBeUndefined();
  });

  test("names it for each of several pictures, cleaned again on the way", () => {
    const chosen = chosenFrom([
      { kind: "image", address: PLATE, maker: "Lena\u202e Orsund" },
      { kind: "image", address: `${PAGE}/8.jpg`, maker: 7 },
      { kind: "image", address: `${PAGE}/9.jpg` },
    ]);
    const built = buildPictures(chosen, { pageUrl: PAGE }, "Plates", "x");
    if (!built.ok) throw new Error("refused");
    const inputs = built.request.params.inputs as { author?: string }[];
    expect(inputs.map((input) => input.author)).toEqual(["Lena Orsund", undefined, undefined]);
  });
});
