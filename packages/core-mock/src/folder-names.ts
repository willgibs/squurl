// What the collections are called that folders become (packages/api README, "Bringing in folders",
// "Collections"). The real core has the same (FolderName.swift); scenario 185 holds the two together.
import { prefixUnits } from "./sentences.ts";

/** The contract's most, in UTF-16 units. */
const MOST = 200;

/** A folder's whole name. */
export const wholeName = (name: string): string => name.normalize("NFC").trim() || "Folder";

/** The first 200 characters of a name. */
export const startOf = (name: string): string => prefixUnits(name, MOST) || "Folder";

/** FNV-1a in 32 bits, as seven letters and digits: of the name as collections are told apart. */
function markOf(name: string): string {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(name.toLowerCase()))
    hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  return hash.toString(36).padStart(7, "0");
}

/** The name of the folder that `way` leads to, by whole names. */
export function nameOfWay(way: readonly string[]): string {
  const name = way.join(" / ");
  if (name.length <= MOST) return name;
  // Two that begin and end alike are two collections, and each is found by this name again.
  const middle = `… ${markOf(name)} …`;
  const left = MOST - middle.length;
  const start = prefixUnits(name, Math.floor(left / 2)).trimEnd();
  const back = [...name].reverse().join("");
  const end = [...prefixUnits(back, Math.ceil(left / 2))].reverse().join("").trimStart();
  return `${start}${middle}${end}`;
}

export type Target = "top" | "collection" | "nested";

/** Where a file goes: its collections, the outer first, and the folders on the way there. */
export interface Place {
  names: string[];
  way: string[];
}

/** Of the files in the folder that `way` leads to; `own` when that is none of those inside. */
export function placeOf(way: readonly string[], own: string, target: Target): Place | null {
  const all = way.length > 0 ? [...way] : [own];
  if (target === "nested") return null;
  if (target === "collection" || all.length === 1) return { names: [nameOfWay(all)], way: all };
  return { names: [nameOfWay(all.slice(0, 1)), nameOfWay(all.slice(1))], way: all };
}

/** What an earlier version called the collection at `step` of a place, where that differs. */
export function formerName({ way }: Place, step: number): string | undefined {
  const name = way.length === step + 1 ? way[step] : undefined;
  return name && name.length > MOST ? startOf(name) : undefined;
}

export const placeKey = (names: readonly string[]): string => names.join("\n").toLowerCase();

/** Every collection of some places, those that only hold others too, by its key. */
export const collectionsOf = (places: Iterable<Place>): Set<string> => {
  const all = new Set<string>();
  for (const { names } of places)
    for (let n = 1; n <= names.length; n++) all.add(placeKey(names.slice(0, n)));
  return all;
};
