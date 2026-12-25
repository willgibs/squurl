// What a person reads as they save a collection as one file: what goes along, what stays, and what
// became of it.
import { COLLECTION_FILE_ITEMS_MAX } from "@squurl/api/limits";
import type { CollectionFileLeftOut, CollectionsFileFactsResult } from "@squurl/api/types";
import type { CollectionFileAnswer } from "../host.ts";
import { byteWords } from "../shell/details.ts";
import { plural } from "../shell/messages.ts";

/** More than most mail takes. */
const MAIL_BYTES = 20_000_000;

const n = (count: number): string => count.toLocaleString("en-US");
const listed = (parts: readonly string[]): string =>
  parts.length < 3
    ? parts.join(" and ")
    : `${parts.slice(0, -1).join(", ")}, and ${parts[parts.length - 1]}`;

/** Of the file as it is now chosen: "30 items, 48 MB". */
export function sizeWords(facts: CollectionsFileFactsResult, places: boolean): string {
  const items = facts.items + (places ? facts.leftOut.places : 0);
  return `${plural(items, "item")}, ${byteWords(facts.byteSize)}`;
}

/** Said beside the size of a file that is not one to mail. */
export const isLarge = ({ byteSize }: CollectionsFileFactsResult): boolean => byteSize > MAIL_BYTES;
export const LARGE = "Larger than most mail takes";

/** What stays here whatever is chosen; null when nothing does. */
export function staysWords({ leftOut }: CollectionsFileFactsResult): string | null {
  const { hidden, missing, otherKinds } = leftOut;
  const parts = [
    hidden > 0 && plural(hidden, "hidden item"),
    missing > 0 &&
      `${plural(missing, "item")} without ${missing === 1 ? "its file" : "their files"}`,
    otherKinds > 0 && `${plural(otherKinds, "file")} of another kind`,
  ].filter((part) => part !== false);
  if (parts.length === 0) return null;
  return `${listed(parts)} ${hidden + missing + otherKinds === 1 ? "stays" : "stay"} here.`;
}

/** What the file says beside its pictures. */
export function goesAlong(places: boolean): string {
  const written =
    "Titles, tags and sources go along. Pictures keep what is written in them, such as the day, the camera";
  return places
    ? `${written}, the author and the place.`
    : `${written} and the author. Places are taken out.`;
}

/** Of the pictures that go only with their places; null when there are none. */
export function placesStay({ places }: CollectionFileLeftOut): string | null {
  if (places === 0) return null;
  return places === 1
    ? "1 picture stays out, as its place cannot be taken out"
    : `${n(places)} pictures stay out, as their places cannot be taken out`;
}

/** What nobody could know before it was made; empty when all went as the panel said. */
export function foundWords(file: CollectionFileAnswer["file"]): string[] {
  if (!file) return [];
  const { places } = file.leftOut;
  const { unchecked } = file;
  return [
    ...(places === 1
      ? ["1 picture stayed out, as its place cannot be taken out. Include places to send it."]
      : places > 1
        ? [
            `${n(places)} pictures stayed out, as their places cannot be taken out. Include places to send them.`,
          ]
        : []),
    ...(unchecked > 0 ? [`${plural(unchecked, "video")} could not be checked for a place.`] : []),
  ];
}

/** Why no file was made, by the reason the core gives. */
export function noFileWords(reason: string): string {
  switch (reason) {
    case "no_room":
      return "There is not enough room for it on the disk.";
    case "too_large":
      return "It is larger than 4 GB, the most one file holds.";
    case "too_many_items":
      return `It has more than ${n(COLLECTION_FILE_ITEMS_MAX)} items, the most one file holds.`;
    case "nothing_to_save":
      return "There is nothing in it that can go along.";
    case "not_writable":
      return "Squurl cannot save to that folder.";
    case "inside_library":
      return "That folder is part of your library. Choose another.";
    case "exists":
      return "Something else has that name there.";
    default:
      return "Something went wrong. Try again.";
  }
}
