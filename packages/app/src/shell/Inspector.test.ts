import type { Collection, Item } from "@squurl/api/types";
import { ToastProvider } from "@squurl/ui";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Inspector, type InspectorProps } from "./Inspector.tsx";
import { tagName } from "./labels.ts";
import { agentName } from "./messages.ts";

// A name an agent or an import chose: a bidi override, a zero-width space and far too long.
const HOSTILE = `\u202Egnp.exe\u200B ${"x".repeat(300)}`;

const item = {
  id: "itm_01",
  kind: "image",
  width: 10,
  height: 10,
  addedAt: "2026-03-04T12:00:00.000Z",
  updatedAt: "2026-03-04T12:00:00.000Z",
  viewCount: 0,
  rev: 1,
  tags: [{ id: "tag_01", name: HOSTILE }],
  collectionIds: ["col_01"],
} as unknown as Item;
const collections = [{ id: "col_01", name: HOSTILE }] as unknown as Collection[];

const render = (it: Item = item, extra: Partial<InspectorProps> = {}) =>
  renderToStaticMarkup(
    createElement(
      ToastProvider,
      null,
      createElement(Inspector, {
        item: it,
        collections,
        onRename: async () => {},
        onNote: async () => {},
        saving: {} as InspectorProps["saving"],
        search: "",
        onShow: () => {},
        tags: [],
        edits: {
          addTag: async () => {},
          removeTag: async () => {},
          addToCollection: async () => {},
          removeFromCollection: async () => {},
          newCollection: () => {},
        },
        shown: true,
        ...extra,
      }),
    ),
  );

describe("a description", () => {
  const told = {
    origin: "agent",
    madeBy: { clientName: HOSTILE },
    writtenAt: "2026-03-04T12:00:00Z",
  };
  const said = (words: string, extra: Partial<InspectorProps> = {}) =>
    render({ ...item, description: { ...told, words } } as unknown as Item, extra);

  it("is text, cleaned, with a search's words marked", () => {
    const html = said("Two \u202elamps <b>by</b> a carved car", { search: "lamp car" });
    expect(html).toContain(
      "Two <mark>lamps</mark> &lt;b&gt;by&lt;/b&gt; a carved <mark>car</mark>",
    );
    expect(html).toContain(`By ${agentName(HOSTILE)}, `);
  });

  it("has no section without one", () => {
    expect(render()).not.toContain("Description");
  });
});

describe("tag names", () => {
  it("are cleaned and cut like any untrusted name", () => {
    const name = tagName({ name: HOSTILE });
    expect(name).not.toMatch(/[\u202E\u200B]/u);
    expect(name.startsWith("gnp.exe")).toBe(true);
    expect(Array.from(name).length).toBeLessThanOrEqual(60);
    expect(tagName({ name: "\u200B " })).toBe("Tag");
  });

  it("never cut through an emoji or a combining mark, and fall back when nothing is left", () => {
    const family = "👨\u200D👩\u200D👧";
    for (const tail of [family, "é", "🇫🇷"]) {
      const name = tagName({ name: `${"x".repeat(58)}${tail.repeat(5)}` });
      expect(name.endsWith("…")).toBe(true);
      expect(name.slice(0, -1)).toBe(`${"x".repeat(58)}${tail}`);
    }
    for (const empty of ["", "   ", "\n\t", "\u202E\u2066", "\u200B\uFEFF"]) {
      expect(tagName({ name: empty })).toBe("Tag");
    }
    expect(tagName({ name: "line\nbreak" })).toBe("line break");
  });

  it("reach the Inspector only cleaned", () => {
    const html = render();
    expect(html).not.toMatch(/[\u202E\u200B]/u);
    expect(html).not.toContain("x".repeat(250));
    expect(html).toContain(tagName({ name: HOSTILE }));
  });
});

describe("the source", () => {
  it("is left out when the item has no source link", () => {
    const html = render({ ...item, fileName: "poster.png" } as Item);
    expect(html).not.toContain("sq-inspector-source");
  });

  it("shows a source title only cleaned, and the host when nothing is left", () => {
    const url = "https://example.com/a";
    expect(render({ ...item, sourceUrl: url, sourceTitle: HOSTILE } as Item)).not.toMatch(
      /[\u202E\u200B]/u,
    );
    expect(render({ ...item, sourceUrl: url, sourceTitle: "\u200B" } as Item)).toContain(
      ">example.com</a>",
    );
  });

  it("does not repeat the page's title where that already stands as the picture's name", () => {
    const from = { sourceUrl: "https://example.com/a", sourceTitle: "Notes on type" };
    const untitled = render({ ...item, ...from } as Item);
    expect(untitled).toContain('placeholder="Notes on type"');
    expect(untitled).toContain(">example.com</a>");
    const titled = render({ ...item, ...from, title: "Harbor poster" } as Item);
    expect(titled).toContain(">Notes on type</a>");
  });
});

describe("a link's address", () => {
  const url = "https://studio.example.com/work/harbour-festival-posters";
  const link = { ...item, kind: "url", url, sourceUrl: url } as Item;

  it("is shown once when the link was saved on its own", () => {
    const html = render(link);
    expect(html).not.toContain("Found on");
    const text = html.replace(/<[^>]+>/g, "|");
    expect(text.split("studio.example.com|/||work|/||harbour-festival-posters").length).toBe(2);
    // left to right, the site and each segment isolated
    expect(html).toMatch(
      /dir="ltr"[^>]*><bdi>studio\.example\.com<\/bdi>\/<wbr\/><bdi>work<\/bdi>/,
    );
    expect(html).toContain(`href="${url}"`);
  });

  it("adds the found-on site, cleaned, when the page differs", () => {
    const html = render({
      ...link,
      kind: "post",
      sourceUrl: "https://www.journal.example.org/2026/11/notes",
      sourceTitle: HOSTILE,
    } as Item);
    expect(html).toContain("Found on");
    expect(html).toContain("><bdi>journal.example.org</bdi></a>");
    expect(html).toContain('href="https://www.journal.example.org/2026/11/notes"');
    expect(html).not.toMatch(/[\u202E\u200B]/u);
  });

  it("falls back to the page it came from for a link with no address of its own", () => {
    const html = render({ ...link, url: undefined } as Item);
    expect(html).toContain(">studio.example.com</a>");
  });

  it("is left to the stage where a link without a picture shows it large", () => {
    expect(render(link, { page: "link" })).not.toContain("studio.example.com");
    const found = { ...link, sourceUrl: "https://journal.example.org/notes" } as Item;
    const html = render(found, { page: "link" });
    expect(html).not.toContain("studio.example.com");
    expect(html).toContain("Found on");
  });
});

describe("the Inspector names each kind as its card does (lane IN1)", () => {
  const plain = { ...item, tags: [], collectionIds: [] } as unknown as Item;
  const titleOf = (html: string) => /<textarea[^>]*aria-label="Title"[^>]*>/.exec(html)?.[0] ?? "";
  const url = "https://www.example.org/notes/grids-and-margins";

  it("gives a link without a title, a PDF and a file the names their cards show", () => {
    const cases: [Partial<Item>, string][] = [
      [{ kind: "url", url, sourceUrl: url }, "example.org/notes/grids-and-margins"],
      [
        { kind: "file", mime: "application/pdf", fileName: "Spring poster brief.pdf" },
        "Spring poster brief.pdf",
      ],
      [{ kind: "file", mime: "application/zip", fileName: "fonts.zip" }, "fonts.zip"],
    ];
    for (const [fields, name] of cases) {
      const field = titleOf(render({ ...plain, ...fields } as Item));
      expect(field).toContain(`placeholder="${name}"`);
      expect(field).toContain("data-named");
    }
  });

  it("says Untitled only when nothing names the item", () => {
    const field = titleOf(render(plain));
    expect(field).toContain('placeholder="Untitled"');
    expect(field).not.toContain("data-named");
  });

  it("leaves out rows that do not apply: a note and a PDF have no pixel size", () => {
    const note = render({
      ...plain,
      kind: "note",
      note: "Warmer red",
      width: 800,
      height: 600,
    } as Item);
    expect(note).not.toContain("800 × 600");
    const pdf = render({
      ...plain,
      kind: "file",
      mime: "application/pdf",
      fileName: "brief.pdf",
      width: 612,
      height: 792,
      byteSize: 594,
    } as Item);
    expect(pdf).not.toContain("612 × 792");
    expect(pdf).toContain("594 bytes");
  });

  it("shows a note's words once: on its page, not again as a note", () => {
    const note = render({ ...plain, kind: "note", note: "Warmer red for the poster" } as Item);
    expect(note).not.toContain("Warmer red for the poster</textarea>");
    expect(note).not.toContain('aria-label="Add a Note"');
    expect(render(plain)).toContain('aria-label="Add a Note"');
  });
});

describe("nothing is shown for what is empty", () => {
  const plain = { ...item, tags: [], collectionIds: [] } as unknown as Item;

  it("a new save has its name, what can be added, and its facts", () => {
    const html = render(plain);
    for (const part of ["sq-shell-chips", "sq-inspector-note", "sq-inspector-palette", "<h3"])
      expect(html).not.toContain(part);
    expect(html).toContain("sq-inspector-offers");
    expect(html).toContain("Image");
  });

  it("a page's own name is not repeated: a title is offered instead", () => {
    const html = render({ ...plain, kind: "note", note: "Warmer red" } as Item, { page: "note" });
    expect(html).not.toContain('aria-label="Title"');
    expect(html).toContain('aria-label="Add a Title"');
    const titled = { ...plain, kind: "note", note: "Warmer red", title: "Spring" } as Item;
    expect(render(titled, { page: "note" })).toContain('aria-label="Title"');
  });

  it("a file's name is a fact only while it is not already the title or on the stage", () => {
    const file = { ...plain, fileName: "harbor-final.png" } as Item;
    expect(render({ ...file, title: "Harbor" } as Item)).toContain("harbor-final.png</bdi>");
    expect(render(file)).not.toContain("harbor-final.png</bdi>");
    expect(render({ ...file, title: "Harbor" } as Item, { page: "file" })).not.toContain(
      "harbor-final.png</bdi>",
    );
    // A missing one is always said.
    expect(render(file, { fileMissing: true })).toContain("harbor-final.png · missing");
  });

  it("many tags fold to ten and the count of the rest", () => {
    const tags = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ id: `t${i}`, name: `study ${i + 1}` }));
    const thirty = render({ ...plain, tags: tags(30) } as unknown as Item);
    expect(thirty).toContain("study 10<");
    expect(thirty).not.toContain("study 11<");
    expect(thirty).toContain(">20 More<");
    expect(thirty).toContain('aria-label="Show All 30 Tags"');
    expect(render({ ...plain, tags: tags(12) } as unknown as Item)).not.toContain("More<");
  });

  it("the way out of the Trash shows only in it", () => {
    const onRestore = async () => {};
    expect(render(plain, { onRestore })).not.toContain("Restore");
    const trashedAt = new Date(Date.now() - 86_400_000).toISOString();
    const html = render({ ...plain, trashedAt } as Item, { onRestore });
    expect(html).toContain("In the Trash, 29 days left");
    expect(html).toContain("Restore");
  });
});
