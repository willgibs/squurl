// What is said of a picture that is not saved, and of what was found like it.
import { ALIKE_WITHIN } from "@squurl/data";
import { cleanName } from "../shell/labels.ts";
import type { LibraryRows } from "../shell/useLibraryRows.ts";

/** What the search says while a picture is over the window. */
export const FIND_WORDS = "Find what looks like this";
export const READING_WORDS = "Looking…";

/** Why nothing was looked for: what a toast says, and the lines under it. */
export interface NotAsked {
  title: string;
  lines?: string[];
}

export const ONE_AT_A_TIME: NotAsked = { title: "Look for one picture at a time" };
export const NOT_THERE: NotAsked = {
  title: "The picture did not arrive",
  lines: ["Save it to a folder first, then drop it from there."],
};
export const TOO_LARGE: NotAsked = { title: "The picture is too large to look for" };

/** `name`: its file's, which anybody can have written. */
export const noPicture = (name: string | undefined): NotAsked => {
  const clean = cleanName(name, 60);
  return {
    title: clean ? `“${clean}” has no picture to look for` : "There is no picture to look for",
    lines: ["A photo or another image can be looked for. A video, a PDF and an SVG cannot."],
  };
};

/**
 * The line over what was found, or null before there is an answer, and where nothing was found: the
 * page says that itself. `here`: only a part of the library was looked through.
 */
export function foundLine(answer: LibraryRows["likeAnswer"], here: boolean): string | null {
  if (!answer || answer.got === 0) return null;
  if (answer.same) return "This picture is in the library already. It comes first.";
  if ((answer.nearest ?? 0) > ALIKE_WITHIN)
    return `Nothing${here ? " here" : ""} looks much like this picture. These come closest.`;
  return "This picture is not saved. These look most like it.";
}
