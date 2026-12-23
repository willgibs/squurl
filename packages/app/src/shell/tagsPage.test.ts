import type { Tag } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import { tagName } from "./labels.ts";
import {
  tagDeleted,
  tagDeleteTip,
  tagNameEmpty,
  tagNameTaken,
  tagRefused,
  tagSaves,
  tagsCount,
  tagsNoMatch,
} from "./settingsWords.ts";
import { checkRename, findTags, orderTags, tagShownName } from "./tagsPage.ts";

const ZWSP = String.fromCharCode(0x200b);
const FSI = String.fromCharCode(0x2068);
const PDI = String.fromCharCode(0x2069);
const RLO = String.fromCharCode(0x202e);
const q = (s: string) => `“${FSI}${s}${PDI}”`;

const tag = (name: string, itemCount = 1, id = name): Tag =>
  ({ id, name, itemCount, createdAt: "2026-12-01T00:00:00.000Z", rev: 1 }) as unknown as Tag;

describe("orderTags", () => {
  const tags = [tag("blue", 164), tag("Poster", 212), tag("type", 188), tag("amber", 164)];
  it("Most used: most first, ties by name", () => {
    expect(orderTags(tags, "used").map((t) => t.name)).toEqual(["Poster", "type", "amber", "blue"]);
  });
  it("Name: by name ignoring case", () => {
    expect(orderTags(tags, "name").map((t) => t.name)).toEqual(["amber", "blue", "Poster", "type"]);
  });
  it("leaves the list it was given as it was", () => {
    orderTags(tags, "name");
    expect(tags[0]?.name).toBe("blue");
  });
});

describe("findTags", () => {
  const tags = [tag("type"), tag("typeface specimens"), tag("Typography"), tag("poster")];
  it("finds by any part of the shown name, ignoring case", () => {
    expect(findTags(tags, "ty").map((t) => t.name)).toEqual([
      "type",
      "typeface specimens",
      "Typography",
    ]);
    expect(findTags(tags, "SPEC").map((t) => t.name)).toEqual(["typeface specimens"]);
    expect(findTags(tags, "tyq")).toEqual([]);
    expect(findTags(tags, "  ")).toHaveLength(4);
  });
  it("matches what the person sees, not invisible characters", () => {
    expect(findTags([tag(`po${ZWSP}ster`)], "poster")).toHaveLength(1);
  });
});

describe("checkRename", () => {
  const blue = tag("blue", 164);
  const all = [blue, tag("poster", 212), tag(`gr${ZWSP}id`, 97), tag(`${RLO}dusk`, 12)];
  it("sends nothing for an unchanged name", () => {
    expect(checkRename(all, blue, "blue")).toEqual({ kind: "unchanged" });
    expect(checkRename(all, blue, "  blue ")).toEqual({ kind: "unchanged" });
  });
  it("a change of case alone is a rename", () => {
    expect(checkRename(all, blue, "Blue")).toEqual({ kind: "send", name: "Blue" });
  });
  it("refuses an empty name", () => {
    expect(checkRename(all, blue, "   ")).toEqual({ kind: "empty" });
  });
  it("refuses another tag's name, ignoring case", () => {
    expect(checkRename(all, blue, "POSTER")).toMatchObject({
      kind: "taken",
      tag: { name: "poster" },
    });
  });
  it("refuses a name equal to another tag's shown name (a look-alike)", () => {
    expect(checkRename(all, blue, "grid")).toMatchObject({ kind: "taken" });
    expect(checkRename(all, blue, "Dusk")).toMatchObject({ kind: "taken" });
  });
  it("refuses a typed name with an invisible character that equals another's stored name", () => {
    expect(checkRename(all, blue, `gr${ZWSP}id`)).toMatchObject({ kind: "taken" });
  });
  it("refuses a typed name that shows as another tag's name (an invisible character typed)", () => {
    expect(checkRename(all, blue, `pos${ZWSP}ter`)).toMatchObject({
      kind: "taken",
      tag: { name: "poster" },
    });
    expect(checkRename(all, blue, `${RLO}Poster`)).toMatchObject({ kind: "taken" });
  });
  it("a name that shows as nothing is empty; one that shows as its own is unchanged", () => {
    expect(checkRename(all, blue, ZWSP)).toEqual({ kind: "empty" });
    expect(checkRename(all, blue, `bl${ZWSP}ue`)).toEqual({ kind: "unchanged" });
  });
  it("cuts the name at 100 UTF-16 units between code points", () => {
    const r = checkRename(all, blue, `${"x".repeat(99)}😀tail`);
    expect(r).toEqual({ kind: "send", name: "x".repeat(99) });
  });
});

describe("a tag's name in a sentence", () => {
  it("is shown through tagName, as everywhere a tag is named", () => {
    const long = "m".repeat(100);
    expect(tagDeleted(long, 2)).toBe(`Deleted ${q(tagName(tag(long)))} from 2 items`);
    expect(tagName(tag(long))).toHaveLength(60);
  });
});

describe("tagShownName", () => {
  it("keeps a 100-character name whole for its tooltip", () => {
    const long = "m".repeat(100);
    expect(tagShownName(tag(long))).toBe(long);
  });
  it("cleans what cannot be shown", () => {
    expect(tagShownName(tag(`${RLO}dusk`))).toBe("dusk");
  });
});

describe("the page's words", () => {
  it("counts as the app writes numbers", () => {
    expect(tagsCount(412)).toBe("412 tags");
    expect(tagsCount(1)).toBe("1 tag");
    expect(tagsCount(412, 4)).toBe("4 of 412");
    expect(tagsCount(1284, 0)).toBe("0 of 1,284");
    expect(tagSaves(212)).toBe("212 items");
    expect(tagSaves(1)).toBe("1 item");
    expect(tagSaves(1284)).toBe("1,284 items");
  });
  it("names the tag isolated in every sentence", () => {
    expect(tagDeleteTip("blue", 164)).toBe(`Delete ${q("blue")} · 164 items lose it`);
    expect(tagDeleteTip("x", 1)).toBe(`Delete ${q("x")} · 1 item loses it`);
    expect(tagDeleted("blue", 164)).toBe(`Deleted ${q("blue")} from 164 items`);
    expect(tagNameTaken("poster", "blue")).toBe(
      `There is already a tag named ${q("poster")}. Choose another name, or press Escape to keep ${q("blue")}.`,
    );
    expect(tagNameEmpty("blue")).toBe(`A tag needs a name. Press Escape to keep ${q("blue")}.`);
    expect(tagsNoMatch("tyq")).toBe(`No tag matches ${q("tyq")}.`);
    expect(tagRefused("rename", "blue", "the tag is gone")).toBe(
      `Could not rename ${q("blue")}: the tag is gone`,
    );
  });
  it("a hostile name cannot reorder or break a sentence", () => {
    expect(tagDeleted(`${RLO}evil\nname`, 2)).toBe(`Deleted ${q2("evil name")} from 2 items`);
  });
});

function q2(s: string): string {
  return `“${FSI}${s}${PDI}”`;
}
