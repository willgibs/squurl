// The first launch (round 14, board R14-2, options A, A and A): the empty library's quiet start,
// its three ways in, and the words of the sample library opened at run time.
import { plural } from "./messages.ts";

export const START_TITLE = "Start your library";
export const START_TEXT = "Drop pictures here, paste one, or choose Add.";
/** The words by the pointer while something is dragged over the empty library (w4). */
export const START_DROP = "Add to your library";

export const SAMPLE_TITLE = "Sample library";
export const SAMPLE_TEXT = "Pictures to try Squurl with. Changes here are not kept.";
export const SAMPLE_FAILED = "Could not open the sample library.";
export const TRY_SAMPLES = "Try the sample library";
export const LEAVE_SAMPLES = "Leave the sample library";

/** The gap between the start's buttons, in a row and stacked (round 15, point 3). */
export const START_GAP = 6;

/**
 * What a view with nothing in it shows: words or chips with no match say so; chosen kinds keep
 * their own way out; otherwise the view's empty state (the start, in All).
 */
export function whichEmpty(o: {
  searching: boolean;
  kinds: boolean;
}): "no-results" | "no-kinds" | "empty" {
  if (o.searching) return "no-results";
  return o.kinds ? "no-kinds" : "empty";
}

/** The start's buttons stack when their row, at its own widths, does not fit the room it has. */
export function buttonsStack(widths: readonly number[], gap: number, room: number): boolean {
  const row = widths.reduce((sum, w) => sum + w, 0) + gap * Math.max(0, widths.length - 1);
  return row > room;
}

/** A paste, drop or Add while the samples are open goes to the person's own library (w9). */
export function addedToYourLibrary(count: number): string {
  return `Added ${plural(count, "item")} to your library`;
}
