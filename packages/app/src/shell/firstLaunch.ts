// The first launch (round 14, board R14-2, options A, A and A): the empty library's quiet start,
// its three ways in, and the words of the sample library opened at run time.
import { plural } from "./messages.ts";

export const START_TITLE = "Start your library";
export const START_TEXT = "Drop pictures here, paste one, or choose Add.";
/** Where the host names folders (the Mac app). */
export const START_TEXT_FOLDERS = "Drop pictures or a whole folder here, paste, or choose Add.";
/** The words by the pointer while something is dragged over the empty library (w4). */
export const START_DROP = "Add to your library";

export const SAMPLE_TITLE = "Sample library";
export const SAMPLE_TEXT = "Pictures to try Squurl with. Changes here are not kept.";
export const SAMPLE_FAILED = "Could not open the sample library";
export const TRY_SAMPLES = "Try the Sample Library";
export const LEAVE_SAMPLES = "Leave the Sample Library";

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

/** A paste, drop or Add while the samples are open goes to the person's own library (w9). */
export function addedToYourLibrary(count: number): string {
  return `Added ${plural(count, "item")} to your library`;
}
