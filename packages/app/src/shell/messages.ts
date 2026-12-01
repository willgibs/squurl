// What the shell says in toasts and the Trash's questions, kept apart so the wording is tested
// without a DOM.
import { TRASH_DAYS_BEFORE_DELETION as TRASH_DAYS } from "@squurl/api/limits";
import type { AddReport } from "@squurl/data";
import { cleanUntrustedText } from "@squurl/ui";

export const plural = (n: number, one: string, many = `${one}s`): string =>
  `${n.toLocaleString()} ${n === 1 ? one : many}`;

const REASONS: Record<AddReport["failed"][number]["reason"], [one: string, many: string]> = {
  too_large: ["it is larger than 20 MB", "they are larger than 20 MB"],
  unsupported: ["only images and videos can be added", "only images and videos can be added"],
  unreadable: ["the file could not be read", "the files could not be read"],
  refused: ["the library refused it", "the library refused them"],
};

/** One message for every file that could not be added, with the reason when they share one. */
export function failureMessage(failed: AddReport["failed"]): string {
  const f = failed[0];
  if (failed.length === 1 && f) {
    const why = f.reason === "refused" && f.message ? f.message : REASONS[f.reason][0];
    return `Could not add ${f.name}: ${why}`;
  }
  const reasons = new Set(failed.map((x) => x.reason));
  const lead = `Could not add ${plural(failed.length, "file")}`;
  if (reasons.size === 1 && f) return `${lead}: ${REASONS[f.reason][1]}`;
  const counts = [...reasons].map((r) => {
    const n = failed.filter((x) => x.reason === r).length;
    const label = {
      too_large: "too large",
      unsupported: "not an image or video",
      unreadable: "unreadable",
      refused: "refused",
    }[r];
    return `${n.toLocaleString()} ${label}`;
  });
  return `${lead} (${counts.join(", ")})`;
}

// ------------------------------------------------------------------ Trash (board R11-1, A)

/** The line under the toolbar in the Trash (w1). The number is the contract's, never typed. */
export const TRASH_LINE = `Items in the Trash are deleted after ${TRASH_DAYS} days.`;
/** The empty Trash's line (w7). */
export const TRASH_EMPTY_TEXT = `Items you move to the Trash wait here for ${TRASH_DAYS} days.`;

const DAY_MS = 86_400_000;

/**
 * A trashed item's hover caption (w1): the whole 24-hour periods left before the core deletes it,
 * rounded up, and within the last 24 hours (or past due) "Less than a day left". Null when the
 * item carries no usable `trashedAt`.
 */
export function daysLeft(trashedAt: string | undefined, now: number): string | null {
  const at = trashedAt ? Date.parse(trashedAt) : Number.NaN;
  if (Number.isNaN(at)) return null;
  const left = at + TRASH_DAYS * DAY_MS - now;
  if (left < DAY_MS) return "Less than a day left";
  const days = Math.ceil(left / DAY_MS);
  return days === 1 ? "1 day left" : `${days.toLocaleString()} days left`;
}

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
  "They leave your library and this Mac, and every collection and board they were in.";

/** The Empty Trash question's body (w5), with the Trash's count. */
export const emptyTrashText = (count: number): string =>
  `All ${plural(count, "item")} in the Trash will be deleted for good, including any an app moved there.`;

export const CANNOT_UNDO = "This can’t be undone.";

/** The toast after a deletion forever (w9): it offers no Undo. */
export const deletedForever = (count: number): string => `Deleted ${plural(count, "item")} forever`;
