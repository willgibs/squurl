import type { Collection, Item } from "@squurl/api/types";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Inspector } from "./Inspector.tsx";
import { tagName } from "./labels.ts";

// A name an agent or an import chose: a bidi override, a zero-width space and far too long.
const HOSTILE = `‮gnp.exe​ ${"x".repeat(300)}`;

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

const render = () =>
  renderToStaticMarkup(
    createElement(Inspector, { item, collections, onRename: () => {}, onClose: () => {} }),
  );

describe("tag names", () => {
  it("are cleaned and cut like any untrusted name", () => {
    const name = tagName({ name: HOSTILE });
    expect(name).not.toMatch(/[‮​]/u);
    expect(name.startsWith("gnp.exe")).toBe(true);
    expect(Array.from(name).length).toBeLessThanOrEqual(60);
    expect(tagName({ name: "​ " })).toBe("Tag");
  });

  it("reach the Inspector only cleaned", () => {
    const html = render();
    expect(html).not.toMatch(/[‮​]/u);
    expect(html).not.toContain("x".repeat(250));
    expect(html).toContain(tagName({ name: HOSTILE }));
  });
});
