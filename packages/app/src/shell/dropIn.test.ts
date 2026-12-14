import type { ActivityID, CollectionID, ItemID } from "@squurl/api/types";
import type { AddReport } from "@squurl/data";
import { describe, expect, it } from "vitest";
import { addedToasts, droppedLinks, dropWords, pastedAddress } from "./dropIn.ts";
import { addedTitle, addressIn, duplicateTitle } from "./messages.ts";

const data = (entries: Record<string, string>) =>
  ({
    types: Object.keys(entries),
    getData: (type: string) => entries[type] ?? "",
  }) as unknown as DataTransfer;

const report = (o: Partial<AddReport> = {}): AddReport => ({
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
    expect(duplicateTitle(d(false, false), true)).toBe("This link is already in your library");
    expect(duplicateTitle(d(true, false), true)).toBe("This link is already in the Trash");
    expect(duplicateTitle(d(false, true), true)).toBe("This link is already hidden");
    expect(duplicateTitle(d(false, false), false)).toBe("A page is already in your library");
  });

  it("gives one toast with every activity, then duplicates and refusals", () => {
    const files = report({
      added: ids(2),
      filed: 1,
      activityIds: ["act_1", "act_2"] as ActivityID[],
    });
    const links = report({
      added: ids(0),
      failed: [{ name: "https://x.com/", reason: "refused" }],
      activityIds: [],
    });
    expect(addedToasts(files, links, INTERIORS)).toEqual([
      { title: "Added 3 items to Interiors", activityIds: ["act_1", "act_2"] },
      { title: "This address can’t be saved." },
    ]);
  });

  it("into a collection says only the duplicates left in the Trash", () => {
    const files = report({
      duplicates: [
        { id: "itm_1" as ItemID, name: "a.png", trashed: false, hidden: false },
        { id: "itm_2" as ItemID, name: "b.png", trashed: true, hidden: false },
      ],
      filed: 1,
      activityIds: ["act_3"] as ActivityID[],
    });
    expect(addedToasts(files, null, INTERIORS)).toEqual([
      { title: "Added 1 item to Interiors", activityIds: ["act_3"] },
      { title: "b.png is already in the Trash" },
    ]);
  });

  it("into a collection still says the duplicates a failed filing left out", () => {
    const files = report({
      duplicates: [{ id: "itm_1" as ItemID, name: "a.png", trashed: false, hidden: false }],
      filed: 0,
    });
    expect(addedToasts(files, null, INTERIORS)).toEqual([
      { title: "a.png is already in your library" },
    ]);
  });

  it("a pasted link: added, or already saved", () => {
    expect(
      addedToasts(null, report({ added: ids(1), activityIds: ["act_4"] as ActivityID[] }), null),
    ).toEqual([{ title: "Added a link", activityIds: ["act_4"] }]);
    const seen = report({
      duplicates: [{ id: "itm_1" as ItemID, name: "x", trashed: false, hidden: false }],
    });
    expect(addedToasts(null, seen, null)).toEqual([
      { title: "This link is already in your library" },
    ]);
  });

  it("the label by the pointer, with and without a count", () => {
    expect(dropWords(INTERIORS, 3)).toBe("Add 3 items to Interiors");
    expect(dropWords(INTERIORS, 0)).toBe("Add to Interiors");
  });
});
