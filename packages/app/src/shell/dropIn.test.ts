import type { CollectionID, ItemID, UndoTarget } from "@squurl/api/types";
import type { AddReport } from "@squurl/data";
import { describe, expect, it } from "vitest";
import {
  addedTitle,
  addedToasts,
  duplicateTitles,
  failureMessage,
  withMissing,
} from "./addedWords.ts";
import {
  draggedFiles,
  draggedItems,
  dropLabelAt,
  droppedLinks,
  dropWords,
  mayBePicture,
  pastedAddress,
} from "./dropIn.ts";
import { addressIn } from "./messages.ts";

const data = (entries: Record<string, string>) =>
  ({
    types: Object.keys(entries),
    getData: (type: string) => entries[type] ?? "",
  }) as unknown as DataTransfer;

const report = (o: Partial<AddReport> = {}): AddReport => ({
  ids: [],
  added: [],
  duplicates: [],
  failed: [],
  activityIds: [],
  ...o,
});
const ids = (n: number) => Array.from({ length: n }, (_, i) => `itm_${i}` as ItemID);
const INTERIORS = { id: "col_1" as CollectionID, name: "Interiors" };

describe("the address a paste is", () => {
  it("takes one http or https address with a host, trimmed", () => {
    expect(addressIn("https://example.com/a?b#c")).toBe("https://example.com/a?b#c");
    expect(addressIn("  http://example.com \n")).toBe("http://example.com");
  });

  it("refuses two words, another scheme, no host and more than 4,096 characters", () => {
    expect(addressIn("https://example.com and more")).toBeNull();
    expect(addressIn("ftp://example.com/file")).toBeNull();
    expect(addressIn("https:///path")).toBeNull();
    expect(addressIn("https://")).toBeNull();
    expect(addressIn("example.com")).toBeNull();
    const long = `https://example.com/${"a".repeat(4096 - 20)}`;
    expect(long).toHaveLength(4096);
    expect(addressIn(long)).toBe(long);
    expect(addressIn(`${long}a`)).toBeNull();
  });

  it("takes no hostile text for an address", () => {
    for (const t of [
      "javascript:alert(1)",
      "file:///etc/passwd",
      "data:text/html,<b>x</b>",
      "https://exa mple.com/",
      "https://example.com/a\u2028b",
      "https://exam\u0000ple.com/",
      "https://exam\u202Eple.com/",
      "https://\u200B/",
      "https://?x",
      "https://#x",
    ]) {
      expect(addressIn(t), JSON.stringify(t)).toBeNull();
    }
  });

  it("reads text/uri-list first, else the plain text", () => {
    expect(pastedAddress(data({ "text/uri-list": "# a comment\nhttps://a.com/" }))).toBe(
      "https://a.com/",
    );
    expect(pastedAddress(data({ "text/plain": " https://b.com/x " }))).toBe("https://b.com/x");
    expect(pastedAddress(data({ "text/plain": "a note" }))).toBeNull();
    expect(pastedAddress(data({ "text/uri-list": "https://a.com/\nhttps://b.com/" }))).toBeNull();
  });

  it("takes every address of a drop once", () => {
    expect(
      droppedLinks(
        data({ "text/uri-list": "https://a.com/\r\nftp://x\nhttps://a.com/\nhttps://b.com/" }),
      ),
    ).toEqual([{ url: "https://a.com/" }, { url: "https://b.com/" }]);
  });
});

describe("the words of a save by hand", () => {
  it("says links and items, into a collection or not", () => {
    expect(addedTitle(0, 1)).toBe("Added a link");
    expect(addedTitle(0, 3)).toBe("Added 3 links");
    expect(addedTitle(1, 0)).toBe("Added 1 item");
    expect(addedTitle(2, 1)).toBe("Added 3 items");
    expect(addedTitle(3, 0, "Interiors")).toBe("Added 3 items to Interiors");
    expect(addedTitle(0, 1, "Interiors")).toBe("Added a link to Interiors");
  });

  it("names a link already saved as this link", () => {
    const d = (trashed: boolean, hidden: boolean) => [
      { id: "itm_1" as ItemID, name: "A page", trashed, hidden },
    ];
    expect(duplicateTitles([], d(false, false))).toEqual(["This link is already in your library"]);
    expect(duplicateTitles([], d(true, false))).toEqual(["This link is already in the Trash"]);
    expect(duplicateTitles([], d(false, true))).toEqual(["This link is already hidden"]);
    expect(duplicateTitles(d(false, false), [])).toEqual(["A page is already in your library"]);
    expect(duplicateTitles(d(true, true), [])).toEqual(["A page is already in the Trash"]);
  });

  describe("duplicates in several places", () => {
    let n = 0;
    const dup = (where: "library" | "trash" | "hidden", name = `f${++n}.png`) => ({
      id: `itm_${++n}` as ItemID,
      name,
      trashed: where === "trash",
      hidden: where === "hidden",
    });
    const many = (k: number, where: "library" | "trash" | "hidden") =>
      Array.from({ length: k }, () => dup(where));

    it("counts several in one place there", () => {
      expect(duplicateTitles(many(3, "library"), [])).toEqual(["3 items already in your library"]);
      expect(duplicateTitles(many(2, "trash"), [])).toEqual(["2 items already in the Trash"]);
      expect(duplicateTitles(many(2, "hidden"), [])).toEqual(["2 items already hidden"]);
      expect(duplicateTitles([dup("trash")], [dup("trash")])).toEqual([
        "2 items already in the Trash",
      ]);
    });

    it("says a mix of places in one line of numbers, library, Trash, hidden", () => {
      const line = (f: ReturnType<typeof dup>[], l: ReturnType<typeof dup>[] = []) =>
        duplicateTitles(f, l);
      expect(line([dup("library"), dup("trash")])).toEqual([
        "Already in Squurl: 1 in your library, 1 in the Trash",
      ]);
      expect(line([dup("hidden"), dup("library")])).toEqual([
        "Already in Squurl: 1 in your library, 1 hidden",
      ]);
      expect(line([dup("hidden"), dup("trash")])).toEqual([
        "Already in Squurl: 1 in the Trash, 1 hidden",
      ]);
      expect(line([dup("hidden"), dup("trash", "Harbor poster"), ...many(2, "library")])).toEqual([
        "Already in Squurl: 2 in your library, 1 in the Trash, 1 hidden",
      ]);
      // Files and links together, one and several in each place; no names in a mix.
      expect(line([dup("library", "a.png"), ...many(2, "trash")], [dup("hidden")])).toEqual([
        "Already in Squurl: 1 in your library, 2 in the Trash, 1 hidden",
      ]);
      expect(line([dup("library", "")], [dup("library"), dup("trash"), dup("trash")])).toEqual([
        "Already in Squurl: 2 in your library, 2 in the Trash",
      ]);
    });

    it("keeps the one-place sentences for a save without a name", () => {
      expect(duplicateTitles([dup("library", "")], [])).toEqual([
        "This item is already in your library",
      ]);
    });

    it("says 500 in a drop in three places in one line", () => {
      const files = [...many(200, "library"), ...many(150, "trash"), ...many(150, "hidden")];
      expect(duplicateTitles(files, [])).toEqual([
        "Already in Squurl: 200 in your library, 150 in the Trash, 150 hidden",
      ]);
    });
  });

  describe("one toast for one drop", () => {
    let n = 0;
    const dup = (where: "library" | "trash" | "hidden", name = `f${++n}.png`) => ({
      id: `itm_${++n}` as ItemID,
      name,
      trashed: where === "trash",
      hidden: where === "hidden",
    });
    const act = { kind: "batch", id: "bat_5" } as UndoTarget;

    it("added with one duplicate: the added line, the duplicate under it", () => {
      const files = report({
        added: ids(1),
        undo: act,
        duplicates: [dup("library", "b.png")],
      });
      expect(addedToasts(files, null, null)).toEqual({
        title: "Added 1 item",
        description: ["b.png is already in your library"],
        undo: act,
      });
    });

    it("added with a mix of places: the one line of numbers under it", () => {
      const files = report({
        added: ids(1),
        undo: act,
        duplicates: [dup("trash"), dup("library", "b.png"), dup("trash")],
      });
      expect(addedToasts(files, null, null)).toEqual({
        title: "Added 1 item",
        description: ["Already in Squurl: 1 in your library, 2 in the Trash"],
        undo: act,
      });
    });

    it("added with failures: the failure's line under it", () => {
      const files = report({
        added: ids(2),
        undo: act,
        failed: [{ name: "a.psd", reason: "unsupported" }],
      });
      expect(addedToasts(files, null, null)).toEqual({
        title: "Added 2 items",
        description: [failureMessage(files.failed)],
        undo: act,
      });
    });

    it("added with all three: duplicates, failures, then the refused address", () => {
      const files = report({
        added: ids(1),
        undo: act,
        duplicates: [dup("hidden", "c.png")],
        failed: [{ name: "a.psd", reason: "unsupported" }],
      });
      const links = report({ failed: [{ name: "https://x.com/", reason: "refused" }] });
      expect(addedToasts(files, links, null)).toEqual({
        title: "Added 1 item",
        description: [
          "c.png is already hidden",
          failureMessage(files.failed),
          "This address cannot be saved.",
        ],
        undo: act,
      });
    });

    it("nothing added: the first line is the title, the rest under it", () => {
      const files = report({
        duplicates: [dup("library", "d.png")],
        failed: [{ name: "a.psd", reason: "unsupported" }],
      });
      expect(addedToasts(files, null, null)).toEqual({
        title: "d.png is already in your library",
        description: [failureMessage(files.failed)],
      });
      expect(addedToasts(report(), null, null)).toBeNull();
    });

    it("with the samples open: to your library with Show, the rest under it", () => {
      const files = report({
        added: ids(2),
        undo: act,
        duplicates: [dup("trash", "e.png")],
      });
      expect(addedToasts(files, null, null, true)).toEqual({
        title: "Added 2 items to your library",
        description: ["e.png is already in the Trash"],
        show: ids(2),
      });
    });
  });

  const undo = { kind: "batch", id: "bat_1" } as UndoTarget;

  it("gives one toast with the drop's Undo, then duplicates and refusals", () => {
    const files = report({
      added: ids(2),
      filed: 1,
      undo,
    });
    const links = report({
      added: ids(0),
      failed: [{ name: "https://x.com/", reason: "refused" }],
    });
    expect(addedToasts(files, links, INTERIORS)).toEqual({
      title: "Added 3 items to Interiors",
      description: ["This address cannot be saved."],
      undo,
    });
  });

  it("without a place of its own it names the collection that new items go to", () => {
    const shown = { id: INTERIORS.id, name: "Trade Show" };
    expect(addedToasts(report({ added: ids(1), into: shown, undo }), null, null)?.title).toBe(
      "Added 1 item to Trade Show",
    );
    const link = report({ added: ids(1), into: shown });
    expect(addedToasts(null, link, null)?.title).toBe("Added a link to Trade Show");
    // One that was there and is in the collection now counts with the new ones.
    const duplicates = [
      { id: "itm_1" as ItemID, name: "a.png", trashed: false, hidden: false },
      { id: "itm_2" as ItemID, name: "b.png", trashed: true, hidden: false },
    ];
    expect(addedToasts(report({ duplicates, filed: 1, into: shown }), null, null)).toEqual({
      title: "Added 1 item to Trade Show",
      description: ["b.png is already in the Trash"],
    });
    expect(addedToasts(report({ added: ids(2), into: shown }), null, null, true)?.title).toBe(
      "Added 2 items to Trade Show in your library",
    );
  });

  it("into a collection says only the duplicates left in the Trash", () => {
    const files = report({
      duplicates: [
        { id: "itm_1" as ItemID, name: "a.png", trashed: false, hidden: false },
        { id: "itm_2" as ItemID, name: "b.png", trashed: true, hidden: false },
      ],
      filed: 1,
      undo,
    });
    expect(addedToasts(files, null, INTERIORS)).toEqual({
      title: "Added 1 item to Interiors",
      description: ["b.png is already in the Trash"],
      undo,
    });
  });

  it("into a collection still says the duplicates a failed filing left out", () => {
    const files = report({
      duplicates: [{ id: "itm_1" as ItemID, name: "a.png", trashed: false, hidden: false }],
      filed: 0,
    });
    expect(addedToasts(files, null, INTERIORS)).toEqual({
      title: "a.png is already in your library",
    });
  });

  it("a pasted link: added, or already saved", () => {
    expect(addedToasts(null, report({ added: ids(1), undo }), null)).toEqual({
      title: "Added a link",
      undo,
    });
    const seen = report({
      duplicates: [{ id: "itm_1" as ItemID, name: "x", trashed: false, hidden: false }],
    });
    expect(addedToasts(null, seen, null)).toEqual({
      title: "This link is already in your library",
    });
  });

  it("the label by the pointer, with and without a count", () => {
    expect(dropWords(INTERIORS, 3)).toBe("Add 3 items to Interiors");
    expect(dropWords(INTERIORS, 1)).toBe("Add 1 item to Interiors");
    expect(dropWords(INTERIORS, 0)).toBe("Add to Interiors");
  });

  it("counts the files a drag carries, never a link's several types", () => {
    const kinds = (...k: string[]) => k.map((kind) => ({ kind }));
    expect(draggedFiles(kinds("string", "string", "string"))).toBe(0);
    expect(draggedFiles(kinds("file"))).toBe(1);
    expect(draggedFiles(kinds("file", "string", "file", "file"))).toBe(3);
    expect(draggedFiles(undefined)).toBe(0);
    const files = (...types: string[]) => types.map((type) => ({ kind: "file", type }));
    expect(draggedItems(files("image/png", "video/mp4"))).toBe(2);
    expect(draggedItems(files("image/png", ""))).toBe(0);
    expect(draggedItems([{ kind: "string", type: "" }, ...files("image/png")])).toBe(1);
    expect(draggedItems(undefined)).toBe(0);
  });
});

describe("a promised file that never arrived", () => {
  const act = { kind: "batch", id: "bat_7" } as UndoTarget;

  it("no file missing: the report is as it was, and nothing added says nothing", () => {
    const files = report({ added: ids(1), undo: act });
    expect(withMissing(files, 0)).toBe(files);
    expect(withMissing(files)).toBe(files);
    expect(addedToasts(withMissing(null, 0), null, null)).toBeNull();
  });

  it("one missing alone, with nothing else: one file that could not be read", () => {
    expect(addedToasts(withMissing(null, 1), null, null)).toEqual({
      title: "Could not add 1 file: the file could not be read",
    });
  });

  it("several missing, with nothing else: the files could not be read", () => {
    expect(addedToasts(withMissing(null, 2), null, null)).toEqual({
      title: "Could not add 2 files: the files could not be read",
    });
  });

  it("beside a file that arrived and failed: one count of each reason", () => {
    const files = report({ failed: [{ name: "big.tif", reason: "too_large" }] });
    expect(addedToasts(withMissing(files, 1), null, null)).toEqual({
      title: "Could not add 2 files (1 too large, 1 unreadable)",
    });
  });

  it("beside files that were added: a line of the one toast", () => {
    const files = report({ added: ids(2), undo: act });
    expect(addedToasts(withMissing(files, 1), null, INTERIORS)).toEqual({
      title: "Added 2 items to Interiors",
      description: ["Could not add 1 file: the file could not be read"],
      undo: act,
    });
  });

  it("beside an unreadable file with a name: counted together, never named", () => {
    const files = report({ failed: [{ name: "gone.png", reason: "unreadable" }] });
    expect(failureMessage(withMissing(files, 1)?.failed ?? [])).toBe(
      "Could not add 2 files: the files could not be read",
    );
  });
});

describe("where the words by the pointer stand", () => {
  const words = { w: 160, h: 24 };
  const view = { w: 1280, h: 800 };
  const rail = 236;
  /** The words' box, and what Finder draws around the pointer: an icon, its name, or a list's row. */
  const box = (at: { left: number; middle: number }, w = words.w) => ({
    left: at.left,
    right: at.left + w,
    top: at.middle - words.h / 2,
    bottom: at.middle + words.h / 2,
  });
  const drawn = ({ x, y }: { x: number; y: number }) => [
    { left: x - 32, right: x + 32, top: y - 40, bottom: y + 40 },
    { left: x - 60, right: x + 60, top: y + 34, bottom: y + 66 },
    { left: x - 16, right: x + 260, top: y - 12, bottom: y + 12 },
  ];
  const clear = (a: ReturnType<typeof box>, b: ReturnType<typeof box>) =>
    a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;

  it("anywhere on the page: clear of the icon, its name and a list's row, and in the window", () => {
    for (let x = rail + 1; x <= view.w; x += 7) {
      for (let y = 45; y <= view.h - 20; y += 11) {
        const at = box(dropLabelAt({ x, y }, words, view, rail));
        for (const it of drawn({ x, y })) expect(clear(at, it), `${x}, ${y}`).toBe(true);
        expect(at.left).toBeGreaterThanOrEqual(8);
        expect(at.right).toBeLessThanOrEqual(view.w - 8);
      }
    }
  });

  it("up and to the right, and to the left where the window ends", () => {
    expect(dropLabelAt({ x: 600, y: 400 }, words, view, rail)).toEqual({ left: 648, middle: 372 });
    expect(dropLabelAt({ x: 1200, y: 400 }, words, view, rail)).toEqual({ left: 992, middle: 372 });
  });

  it("over the icon where neither side has the room, under its name at the very top", () => {
    const [long, small] = [
      { w: 360, h: 24 },
      { w: 640, h: 420 },
    ];
    expect(dropLabelAt({ x: 330, y: 200 }, long, small, 0)).toEqual({ left: 150, middle: 140 });
    expect(dropLabelAt({ x: 330, y: 30 }, long, small, 0)).toEqual({ left: 150, middle: 126 });
  });

  it("over a row of the sidebar it stands beside the row, past the sidebar's end", () => {
    expect(dropLabelAt({ x: 120, y: 300 }, words, view, rail)).toEqual({ left: 246, middle: 300 });
    expect(dropLabelAt({ x: 234, y: 300 }, words, view, rail)).toEqual({ left: 250, middle: 300 });
  });
});

describe("whether a drag may be one picture for the search", () => {
  const files = (...types: string[]) =>
    ({
      types: ["Files"],
      items: types.map((type) => ({ kind: "file", type })),
    }) as unknown as DataTransfer;
  it("one picture is, and one whose type is not said while it lasts", () => {
    expect(mayBePicture(files("image/png"))).toBe(true);
    expect(mayBePicture(files(""))).toBe(true);
    // The Mac's web view says only that there are files.
    expect(mayBePicture(files())).toBe(true);
  });
  it("several, a film, an address and nothing are not", () => {
    expect(mayBePicture(files("image/png", "image/png"))).toBe(false);
    expect(mayBePicture(files("video/mp4"))).toBe(false);
    expect(mayBePicture(data({ "text/uri-list": "https://example.com/a.png" }))).toBe(false);
    expect(mayBePicture(null)).toBe(false);
  });
});
