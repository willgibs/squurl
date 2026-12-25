// What a person reads of a collection saved as a file: what it holds, where it goes when the library has
// a collection of its name, and why one cannot be opened. Its name is text from outside.
import { COLLECTION_FILE_ITEMS_MAX } from "@squurl/api/limits";
import type { CollectionID, Move, MoveSameName } from "@squurl/api/types";
import { folderWords, type PanelWords } from "../moves/words.ts";
import { byteWords } from "../shell/details.ts";
import { cleanName } from "../shell/labels.ts";
import { plural } from "../shell/messages.ts";

const n = (count: number): string => count.toLocaleString("en-US");

/** What the page says under the collection's name: how much there is, and what of it is no news. */
export function factsOf(move: Move): string {
  const { collection, found } = move;
  const items = collection?.items ?? move.progress.total;
  const here = collection?.already?.items ?? 0;
  const much = [plural(items, "item"), found.bytes > 0 && byteWords(found.bytes)]
    .filter(Boolean)
    .join(", ");
  if (!collection?.already) return much;
  const news =
    here === 0
      ? "Not in your library yet"
      : here >= items
        ? items === 1
          ? "It is in your library already"
          : "All of them are in your library already"
        : `${n(here)} of them ${here === 1 ? "is" : "are"} in your library already`;
  return `${much}. ${news}`;
}

/** What stays out of it, and why; empty when nothing does. `more`: others are there to be seen. */
export function outOf({ leftOut }: Move, more = true): string {
  const { other, unreadable } = leftOut;
  const items = (count: number) => plural(count, more ? "more item" : "item");
  return [
    unreadable > 0 && `${items(unreadable)} could not be read.`,
    other > 0 &&
      `${items(other)} ${other === 1 ? "is" : "are"} of a kind this Squurl does not know.`,
  ]
    .filter((part) => part !== false)
    .join(" ");
}

/**
 * The collection of its name that has all of it already: there is nothing to add. When it is to join
 * one, `joins`, no other counts.
 */
export function allIn({ collection }: Move, joins?: CollectionID): CollectionID | undefined {
  return collection?.sameName?.find(
    ({ id, shared }) => shared >= collection.items && (!joins || id === joins),
  )?.id;
}

/** The question where it goes, with what Add would bring; the first of the collections has most in common. */
export function whereWords(move: Move, [first]: readonly MoveSameName[]) {
  const { items = 0, shared = 0 } = first ?? {};
  const all = move.collection?.items ?? move.progress.total;
  const missing = all - shared;
  return {
    title: `You have a collection ${folderWords(move)}`,
    text:
      items === 0
        ? "It is empty."
        : shared === 0
          ? `It holds ${plural(items, "other item")}.`
          : `${n(missing)} of these ${n(all)} items ${missing === 1 ? "is" : "are"} not in it yet.`,
  };
}

/** The file at `path` by its own name: "Smart ring.squurl.zip" is “Smart ring”. */
const fileName = (path = ""): string => {
  const own = path.slice(path.lastIndexOf("/") + 1).replace(/(\.squurl)?(\.zip)?$/i, "");
  const name = cleanName(own, 60);
  return name ? `“${name}”` : "This file";
};

const NOTHING = "Nothing was added to your library.";

/** Why a file was not opened, by the refusal's `details.reason`; null for another reason. */
export function fileRefusedWords(
  reason: unknown,
  [path]: readonly string[] = [],
): PanelWords | null {
  const name = fileName(path);
  const could = `${name} could not be opened`;
  switch (reason) {
    case "newer_format":
      return {
        title: `${name} was made by a newer Squurl`,
        text: `Update Squurl to open it. ${NOTHING}`,
        can: false,
        newer: true,
      };
    case "damaged":
      return {
        title: could,
        text: `The file is damaged, or a part of it is missing. Ask for it to be sent again. ${NOTHING}`,
        can: false,
      };
    case "not_a_collection":
      return { title: could, text: `It is not a collection. ${NOTHING}`, can: false };
    case "too_large":
      return {
        title: could,
        text: `A file holds at most ${n(COLLECTION_FILE_ITEMS_MAX)} items and 4 GB, and this one holds more. ${NOTHING}`,
        can: false,
      };
    case "not_there":
      return {
        title: could,
        text: "It is not there any more, or macOS did not let Squurl read it.",
        can: false,
      };
    case "no_room":
      return {
        title: `Not enough room for ${name}`,
        text: "There is not enough free on the library’s disk to open it.",
        can: false,
      };
    default:
      return null;
  }
}

/** Why there is nothing to look at in a file that could be opened; null when there is. */
export function fileBlockedWords(move: Move): PanelWords | null {
  const name = folderWords(move);
  if (move.blocked === "nothing_found")
    return {
      title: `Nothing to see in ${name}`,
      text: outOf(move, false) || "The collection is empty.",
      can: false,
    };
  if (move.blocked === "no_room")
    return {
      title: `Not enough room for ${name}`,
      text: move.room
        ? `This needs ${byteWords(move.room.needed)} on the library’s disk, and ${byteWords(move.room.free)} is free.`
        : "The library’s disk is full.",
      can: false,
    };
  return null;
}
