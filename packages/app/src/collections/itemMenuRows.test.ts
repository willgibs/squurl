import type { Collection, Item } from "@squurl/api/types";
import { describe, expect, test } from "vitest";
import { type MenuCase, type MenuHost, menuRows } from "./itemMenuRows.ts";

const item = (extra: Partial<Item>): Item =>
  ({
    id: "itm_1",
    kind: "image",
    mime: "image/png",
    analysis: "done",
    collectionIds: [],
    ...extra,
  }) as Item;
const mac: MenuHost = {
  quickLook: true,
  inSight: true,
  copy: true,
  share: true,
  reveal: true,
  openFile: true,
  similar: false,
  visits: false,
};
const browser: MenuHost = {
  quickLook: false,
  inSight: false,
  copy: false,
  share: false,
  reveal: false,
  openFile: false,
  similar: false,
  visits: false,
};
const interiors = { id: "col_1", name: "Interiors" } as Collection;

const base: MenuCase = {
  count: 1,
  item: item({}),
  here: null,
  hidden: false,
  host: mac,
  files: null,
  shareable: null,
  appName: "Preview",
};

/** The menu as text: rows by name with their shortcut, "—" for a separator, "#" a label. */
function shown(c: Partial<MenuCase>): string[] {
  const { label, groups } = menuRows({ ...base, ...c });
  const out: string[] = label ? [`# ${label}`] : [];
  groups.forEach((rows, i) => {
    if (i > 0) out.push("—");
    for (const r of rows) out.push(r.shortcut ? `${r.text} (${r.shortcut})` : r.text);
  });
  return out;
}

describe("the card's menu", () => {
  test("one picture: the board's rows, in its order and groups", () => {
    expect(shown({})).toEqual([
      "Quick Look (Space)",
      "Keep in Sight",
      "—",
      "Copy (⌘C)",
      "Share…",
      "—",
      "Show in Finder",
      "Open in Preview",
      "—",
      "Add to Collection",
      "Add to Board",
      "Rename…",
      "—",
      "Hide",
      "Move to Trash (⌘⌫)",
    ]);
  });

  test("one video names its own app, and an unknown app reads Open in default app", () => {
    expect(shown({ item: item({ kind: "video" }), appName: "QuickTime Player" })).toContain(
      "Open in QuickTime Player",
    );
    expect(shown({ appName: null })).toContain("Open in Default App");
  });

  test("what can be kept in sight: a picture, a GIF or a video, and those among several", () => {
    const has = (c: Partial<MenuCase>) => shown(c).includes("Keep in Sight");
    for (const kind of ["image", "gif", "video"] as const)
      expect(has({ item: item({ kind }) })).toBe(true);
    expect(has({ item: item({ kind: "file", mime: "application/pdf" }) })).toBe(false);
    expect(has({ item: item({ kind: "url", url: "https://example.com/a" }) })).toBe(false);
    expect(has({ host: { ...mac, inSight: false } })).toBe(false);
    const several = { count: 3, item: undefined, files: 3, shareable: 3 };
    expect(has({ ...several, sights: 2 })).toBe(true);
    expect(has({ ...several, sights: 0 })).toBe(false);
    expect(has({ ...several, sights: null })).toBe(false);
  });

  test("one link with the page it was found on, and without", () => {
    const link = item({
      kind: "url",
      url: "https://example.com/a",
      sourceUrl: "https://example.com/blog",
    });
    expect(shown({ item: link })).toEqual([
      "Open",
      "Open Link",
      "Open Page It Was Found On",
      "Quick Look (Space)",
      "—",
      "Copy Link Address",
      "Share…",
      "—",
      "Add to Collection",
      "Add to Board",
      "Rename…",
      "—",
      "Hide",
      "Move to Trash (⌘⌫)",
    ]);
    const bare = item({ kind: "post", url: "https://example.com/a" });
    expect(shown({ item: bare })).not.toContain("Open Page It Was Found On");
    expect(shown({ item: bare })).toContain("Open Link");
  });

  test("a link with a picture of its page can have it taken away, and is no file for that", () => {
    const page = item({
      kind: "url",
      url: "https://example.com/a",
      width: 1280,
      height: 800,
      analysis: "done",
    });
    expect(shown({ item: page, host: { ...mac, similar: true } })).toEqual([
      "Open",
      "Open Link",
      "Quick Look (Space)",
      "—",
      "More Like This",
      "—",
      "Copy Link Address",
      "Share…",
      "—",
      "Add to Collection",
      "Add to Board",
      "Rename…",
      "Remove Picture",
      "—",
      "Hide",
      "Move to Trash (⌘⌫)",
    ]);
  });

  test("a file that is not opened from Squurl: Finder alone shows it", () => {
    const rows = shown({ item: item({ kind: "file" }), appName: false });
    expect(rows).toContain("Show in Finder");
    expect(rows.filter((row) => row.startsWith("Open") || row.startsWith("Quick"))).toEqual([]);
    expect(rows[0]).toBe("Copy (⌘C)");
  });

  test("Open is a row of what has no file, and of no file", () => {
    const opens = (extra: Partial<Item>) => shown({ item: item(extra) }).includes("Open");
    for (const kind of ["image", "gif", "video", "file"] as const)
      expect(opens({ kind })).toBe(false);
    for (const kind of ["url", "post"] as const)
      expect(opens({ kind, url: "https://example.com/a" })).toBe(true);
    expect(opens({ kind: "note", note: "Look at the margins" })).toBe(true);
  });

  test("one note: no address rows and no file rows", () => {
    expect(shown({ item: item({ kind: "note", note: "Look at the margins" }) })).toEqual([
      "Open",
      "Quick Look (Space)",
      "—",
      "Share…",
      "—",
      "Add to Collection",
      "Add to Board",
      "Rename…",
      "—",
      "Hide",
      "Move to Trash (⌘⌫)",
    ]);
  });

  test("inside a collection: Remove from and Use as cover after Add to collection", () => {
    const rows = shown({ here: interiors });
    const at = rows.indexOf("Add to Collection");
    expect(rows.slice(at, at + 5)).toEqual([
      "Add to Collection",
      "Add to Board",
      "Remove from Interiors",
      "Use as Cover",
      "Rename…",
    ]);
  });

  test("in Hidden: Unhide instead of Hide", () => {
    const rows = shown({ hidden: true });
    expect(rows).toContain("Unhide");
    expect(rows).not.toContain("Hide");
  });

  test("three selected: the label, and no row that means one item", () => {
    expect(shown({ count: 3, item: undefined, here: interiors, files: 2, shareable: 3 })).toEqual([
      "# 3 items",
      "Quick Look (Space)",
      "—",
      "Copy (⌘C)",
      "Share…",
      "—",
      "Show in Finder",
      "—",
      "Add to Collection",
      "Add to Board",
      "Remove from Interiors",
      "Set Maker…",
      "—",
      "Hide",
      "Move to Trash (⌘⌫)",
    ]);
  });

  test("three with no file among them: no Copy and no Show in Finder", () => {
    const rows = shown({ count: 3, item: undefined, files: 0, shareable: 2 });
    expect(rows).not.toContain("Copy (⌘C)");
    expect(rows).not.toContain("Show in Finder");
    expect(rows).toContain("Share…");
    // Until the records are read, neither shows.
    expect(shown({ count: 3, item: undefined })).not.toContain("Copy (⌘C)");
  });

  test("in a browser: the rows a host command does are absent", () => {
    expect(shown({ host: browser })).toEqual([
      "Add to Collection",
      "Add to Board",
      "Rename…",
      "—",
      "Hide",
      "Move to Trash (⌘⌫)",
    ]);
  });

  test("while the record has not arrived: only the rows that need none", () => {
    expect(shown({ item: undefined, here: interiors })).toEqual([
      "Quick Look (Space)",
      "—",
      "Add to Collection",
      "Add to Board",
      "Remove from Interiors",
      "Use as Cover",
      "—",
      "Hide",
      "Move to Trash (⌘⌫)",
    ]);
  });
});

describe("a stack", () => {
  test("opens, is taken apart, and else is what several are", () => {
    const several = { count: 9, item: undefined, files: 9, shareable: 9 };
    const rows = shown({ ...several, stack: true });
    expect(rows.slice(0, 4)).toEqual(["# 9 items", "Open", "Quick Look (Space)", "Take Apart"]);
    expect(rows.filter((r) => r !== "Open" && r !== "Take Apart")).toEqual(shown(several));
  });
});

describe("More Like This", () => {
  const like = { ...mac, similar: true };
  test("its own group after Quick Look and Keep in Sight, for one picture", () => {
    expect(shown({ host: like }).slice(0, 6)).toEqual([
      "Quick Look (Space)",
      "Keep in Sight",
      "—",
      "More Like This",
      "—",
      "Copy (⌘C)",
    ]);
  });
  test("a picture still being read has it; a file, a note, a link and a failed picture do not", () => {
    expect(shown({ host: like, item: item({ analysis: "pending" }) })).toContain("More Like This");
    // Looks pass, fault 5: a file has a mime but no picture to compare.
    const unread = (extra: Partial<Item>): Item => {
      const { analysis: _analysis, mime: _mime, ...rest } = item(extra);
      return { ...rest, ...extra };
    };
    for (const it of [
      unread({ kind: "file", mime: "application/octet-stream" }),
      unread({ kind: "file", mime: "application/pdf" }),
      unread({ kind: "note" }),
      unread({ kind: "url", url: "https://example.com" }),
      item({ analysis: "failed" }),
    ])
      expect(shown({ host: like, item: it })).not.toContain("More Like This");
  });
  test("absent when several are selected, or while the record has not arrived", () => {
    expect(shown({ host: like, count: 3, files: 3, shareable: 3 })).not.toContain("More Like This");
    expect(shown({ host: like, item: undefined })).not.toContain("More Like This");
  });
});

describe("a missing file (lane MF1)", () => {
  const ONE = "The file for this item is missing.";
  const SEVERAL = "The files for these items are missing.";
  /** The dimmed rows, each with its tooltip. */
  const dimmed = (c: Partial<MenuCase>) =>
    menuRows({ ...base, ...c })
      .groups.flat()
      .filter((r) => r.disabled)
      .map((r) => `${r.text}: ${r.why}`);

  test("one missing save: the rows that need the file are dimmed and say why; the rest act", () => {
    expect(dimmed({ fileMissing: true })).toEqual([
      `Quick Look: ${ONE}`,
      `Keep in Sight: ${ONE}`,
      `Copy: ${ONE}`,
      `Share…: ${ONE}`,
      `Show in Finder: ${ONE}`,
      `Open in Preview: ${ONE}`,
    ]);
    // The same rows in the same places as a save whose file is there.
    expect(shown({ fileMissing: true })).toEqual(shown({}));
    expect(dimmed({})).toEqual([]);
  });

  test("several with some missing: the rows act on the others and none is dimmed", () => {
    const several = { count: 3, item: undefined, files: 2, shareable: 2, missing: 1 };
    expect(dimmed(several)).toEqual([]);
    expect(shown(several)).toContain("Copy (⌘C)");
    expect(shown(several)).toContain("Show in Finder");
  });

  test("several, every file missing: the rows are dimmed as for one, in the plural", () => {
    expect(dimmed({ count: 2, item: undefined, files: 0, shareable: 0, missing: 2 })).toEqual([
      `Quick Look: ${SEVERAL}`,
      `Copy: ${SEVERAL}`,
      `Share…: ${SEVERAL}`,
      `Show in Finder: ${SEVERAL}`,
    ]);
    // A link among them can still be shared and looked at; Copy and Show in Finder cannot.
    expect(dimmed({ count: 3, item: undefined, files: 0, shareable: 1, missing: 2 })).toEqual([
      `Copy: ${SEVERAL}`,
      `Show in Finder: ${SEVERAL}`,
    ]);
  });

  test("Get Picture says how many pages it visits, and only where it can", () => {
    const visits = { ...mac, visits: true };
    const link = item({ kind: "url", mime: undefined, url: "https://a.example/", width: 0 });
    expect(shown({ host: visits, item: link, pictureless: 1 }).slice(0, 4)).toEqual([
      "Open",
      "Open Link",
      "Get Picture",
      "Quick Look (Space)",
    ]);
    const several = (pictureless: number | null, host = visits) =>
      shown({ host, count: 40, item: undefined, pictureless }).filter((r) => r.startsWith("Get"));
    expect(several(5)).toEqual(["Get 5 Pictures"]);
    expect(several(1)).toEqual(["Get Picture"]);
    for (const none of [several(0), several(null), several(5, mac)]) expect(none).toEqual([]);
  });
});
