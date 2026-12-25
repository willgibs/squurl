// Kept searches as the window holds them: a kept search is a search (conditions.ts) under a name.
// The contract writes its conditions in its own words; here they are turned into the chips they
// came from and compared. What is done with one is in searchChanges.ts.
import type {
  Collection,
  CollectionID,
  ItemSort,
  KeptSearch,
  SearchCondition,
  SearchID,
  TagID,
} from "@squurl/api/types";
import {
  type Condition,
  type DateRange,
  RANGES,
  type Search,
  sameCondition,
  sortConditions,
} from "./conditions.ts";

/** What a kept search asks for: a search, and the order when one was chosen for it. */
export interface Asked extends Search {
  sort?: ItemSort | undefined;
}

const rangeOf = (name: string) =>
  (Object.keys(RANGES) as DateRange[]).find((r) => RANGES[r] === name) ?? "today";

function chipOf(c: SearchCondition): Condition {
  switch (c.type) {
    case "tag":
      return { type: "tag", id: c.id };
    case "collection":
      return { type: "collection", id: c.id };
    case "like":
      return { type: "like", id: c.id };
    case "kinds":
      return { type: "kinds", kinds: [...c.kinds] };
    case "added":
      return { type: "added", range: rangeOf(c.range) };
    case "dates":
      return { type: "added", ...(c.from ? { from: c.from } : {}), ...(c.to ? { to: c.to } : {}) };
    case "color":
      return { type: "color", color: c.color, ...(c.word ? { word: c.word } : {}) };
    case "untagged":
      return { type: "untagged" };
  }
}

/** A kept search's conditions as chips. */
export const chipsOf = (kept: Pick<KeptSearch, "conditions">): Condition[] =>
  sortConditions(kept.conditions.map(chipOf));

/** What a kept search asks for, as the search field and the grid take it. */
export const askedBy = (kept: KeptSearch): Asked => ({
  words: kept.words ?? "",
  conditions: chipsOf(kept),
  sort: kept.sort,
});

const kindsInOrder = (c: Condition): Condition =>
  c.type === "kinds" ? { type: "kinds", kinds: [...c.kinds].sort() } : c;

/** Whether two searches ask for the same: the order their chips were chosen in says nothing. */
export function asksTheSame(a: Asked, b: Asked): boolean {
  const theirs = b.conditions.map(kindsInOrder);
  return (
    a.words.trim() === b.words.trim() &&
    a.sort === b.sort &&
    a.conditions.length === theirs.length &&
    a.conditions.map(kindsInOrder).every((c) => theirs.some((d) => sameCondition(c, d)))
  );
}

/** The ids of what a kept search asks for that are deleted, with the last name each is known by. */
export function goneFrom(kept: KeptSearch): ReadonlyMap<string, string | undefined> {
  return new Map(kept.conditions.flatMap((c) => ("gone" in c && c.gone ? [[c.id, c.name]] : [])));
}

/** What a drop on a kept search gives the items. */
export interface Given {
  tags: { id: TagID; name: string }[];
  collections: CollectionID[];
}

/** Null when it asks for more than a hand can give. */
export function given(kept: KeptSearch): Given | null {
  const tags: { id: TagID; name: string }[] = [];
  const collections: CollectionID[] = [];
  if (kept.words || kept.newer) return null;
  for (const c of kept.conditions) {
    if (c.type === "tag" && !c.gone && c.name) tags.push({ id: c.id, name: c.name });
    else if (c.type === "collection" && !c.gone) collections.push(c.id);
    else return null;
  }
  return { tags, collections };
}

/** What has a shelf on the Collections page, and a row in the sidebar: a collection or a kept search. */
export type ShelfID = CollectionID | SearchID;
export type Shelved = Collection | KeptSearch;
export const isSearchID = (id: ShelfID): id is SearchID => id.startsWith("sch_");
export const isSearchShelf = (s: Shelved): s is KeptSearch => isSearchID(s.id);
