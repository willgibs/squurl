// The Trash's questions, and the toasts that follow them, in words.

import { cleanUntrustedText } from "@squurl/ui";
import { plural } from "./messages.ts";

/**
 * The Delete Forever question's title: by count, and for one item its title in quotation
 * marks, shortened as the built dialogs shorten a name and isolated (FSI ... PDI) so its letters
 * cannot reorder the sentence around it.
 */
export function deleteForeverTitle(count: number, title?: string): string {
  if (count !== 1) return `Delete ${plural(count, "item")} forever?`;
  const shown = title ? cleanUntrustedText(title) : "";
  return shown ? `Delete “\u2068${shown}\u2069” forever?` : "Delete this item forever?";
}

/** The Delete Forever question's body. */
export function deleteForeverText(count: number): string {
  return count === 1
    ? "It leaves your library, its collections and this Mac."
    : "They leave your library, their collections and this Mac.";
}

/** The Empty Trash question's body, with what the Trash holds. */
export function emptyTrashText(items: number, boards = 0): string {
  if (items + boards === 1)
    return `The only ${boards ? "board" : "item"} in the Trash will be deleted forever.`;
  const all = [
    ...(items > 0 || boards === 0 ? [plural(items, "item")] : []),
    ...(boards > 0 ? [plural(boards, "board")] : []),
  ];
  return `All ${all.join(" and ")} in the Trash will be deleted forever, including any an app moved there.`;
}

export const CANNOT_UNDO = "This cannot be undone.";

/**
 * The Trash's line while a long deletion is under way: all of it (`all`) or a selection, and how
 * many items are left to delete, unless that is not known.
 */
export function deletingText(all: boolean, left = 0): string {
  const what = all ? "Emptying the Trash" : "Deleting forever";
  return left > 0 ? `${what}: ${plural(left, "item")} left.` : `${what}.`;
}

/** The toast after a deletion forever: it offers no Undo. */
export function deletedForever(items: number, boards = 0): string {
  if (boards === 0) return `Deleted ${plural(items, "item")} forever`;
  const both = items > 0 ? `${plural(items, "item")} and ` : "";
  return `Deleted ${both}${plural(boards, "board")} forever`;
}

/**
 * The toast after a deletion forever that stopped before its end. A large one goes in parts, so
 * some of it is gone: what the Trash still holds is said, or only that there is a rest.
 */
export function notAllDeleted(left?: { items: number; boards: number }): string {
  const what = "Not everything could be deleted";
  if (!left || left.items + left.boards === 0) return `${what}: the rest is still in the Trash`;
  const all = [
    ...(left.items > 0 ? [plural(left.items, "item")] : []),
    ...(left.boards > 0 ? [plural(left.boards, "board")] : []),
  ];
  const verb = left.items + left.boards === 1 ? "is" : "are";
  return `${what}: ${all.join(" and ")} ${verb} still in the Trash`;
}
