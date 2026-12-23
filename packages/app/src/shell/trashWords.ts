// The Trash's questions in words. The toasts that follow them are in messages.ts.

import { cleanUntrustedText } from "@squurl/ui";
import { plural } from "./messages.ts";

/**
 * The Delete Forever question's title (w4): by count, and for one item its title in quotation
 * marks, shortened as the built dialogs shorten a name and isolated (FSI ... PDI) so its letters
 * cannot reorder the sentence around it.
 */
export function deleteForeverTitle(count: number, title?: string): string {
  if (count !== 1) return `Delete ${plural(count, "item")} forever?`;
  const shown = title ? cleanUntrustedText(title) : "";
  return shown ? `Delete “\u2068${shown}\u2069” forever?` : "Delete this item forever?";
}

export const DELETE_FOREVER_TEXT =
  "They leave your library and this Mac, and every collection they were in.";

/** The Empty Trash question's body (w5), with what the Trash holds. */
export function emptyTrashText(items: number, boards = 0): string {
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
