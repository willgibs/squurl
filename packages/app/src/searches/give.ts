// What a drop on a kept search does: one that asks only for tags and collections gives them to the
// items, which then are among what it finds. Any other fills itself, and says so.
import type { Collection, ItemID, KeptSearch } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { type Given, give, given, PartialChangeError } from "@squurl/data";
import { displayName } from "../collections/names.ts";
import { tagName } from "../shell/labels.ts";
import { errorText, plural } from "../shell/messages.ts";
import type { Toast } from "../shell/useUndoLog.ts";

/** What the items are given, by name. */
interface Gives extends Given {
  /** As a sentence lists them: "“poster”, “teal”", or "2 collections, 1 tag". */
  tagged: string;
  added: string;
}

/** Longer than this and the words by the pointer count what they would name. */
const ROOM = 32;

export function givesOf(kept: KeptSearch, collections: readonly Collection[]): Gives | null {
  const gives = given(kept);
  if (!gives) return null;
  const tags = gives.tags.map((t) => `“${tagName(t)}”`);
  const places = gives.collections.map((id) =>
    displayName(collections.find((c) => c.id === id) ?? { name: "" }),
  );
  const named = [...places, ...tags].join(", ");
  const counted = [
    places.length > 0 ? plural(places.length, "collection") : "",
    tags.length > 0 ? plural(tags.length, "tag") : "",
  ].filter(Boolean);
  const list = Array.from(named).length <= ROOM ? named : counted.join(", ");
  // Tags alone are given, and collections taken into; both at once are added to.
  return {
    ...gives,
    ...(places.length === 0 ? { tagged: list, added: "" } : { tagged: "", added: list }),
  };
}

/** "Tag 3 items “poster”, “teal”", "Add 3 items to Spaces, “poster”"; and once it is done. */
export function giveWords(gives: Gives, count: number, done = false): string {
  const n = plural(count, "item");
  if (gives.added) return `${done ? "Added" : "Add"} ${n} to ${gives.added}`;
  const by = gives.tagged.startsWith("“") ? "" : "with ";
  return `${done ? "Tagged" : "Tag"} ${n} ${by}${gives.tagged}`;
}

/** The words by the pointer over a kept search's row. */
export function dropWords(
  kept: KeptSearch,
  collections: readonly Collection[],
  count: number,
): string {
  const gives = givesOf(kept, collections);
  return gives ? giveWords(gives, count) : `“${displayName(kept)}” fills itself`;
}

/** Gives the items what the search asks for, as one change to undo; true once the core has it. */
export async function giveTo(
  o: { client: CoreClient; toast: Toast },
  kept: KeptSearch,
  collections: readonly Collection[],
  ids: readonly ItemID[],
): Promise<boolean> {
  const gives = givesOf(kept, collections);
  if (!gives || ids.length === 0) return false;
  try {
    const did = await give(o.client, gives, ids);
    o.toast(
      did.changed === 0 ? `Already in “${displayName(kept)}”` : giveWords(gives, ids.length, true),
      did.undo,
    );
    return true;
  } catch (error) {
    if (error instanceof PartialChangeError) {
      o.toast(`Only part of it could be done: ${errorText(error)}`, error.done.undo);
    } else o.toast(`Could not change ${plural(ids.length, "item")}: ${errorText(error)}`);
    return false;
  }
}
