import type { EarlierLibrary, LibraryPlace } from "@squurl/api/types";
import { cleanUntrustedText } from "@squurl/ui";

/** A disk's or a folder's name inside a sentence, which its letters cannot turn around. */
const named = (name: string, max?: number): string =>
  `\u2068${cleanUntrustedText(name, max)}\u2069`;

/** The folder the library is in, by its path as the app shows it; null at the top of its disk. */
function folderOf(displayPath: string): string | null {
  const parts = displayPath.split("/").filter((part) => part !== "");
  const folder = parts.at(-2);
  // "/Volumes/T7/Main.squurllibrary" lies in no folder.
  const isDisk = displayPath.startsWith("/Volumes/") && parts.length === 3;
  return folder === undefined || folder === "~" || isDisk ? null : folder;
}

export function whereabouts({
  displayPath,
  disk,
}: Pick<LibraryPlace, "displayPath" | "disk">): string {
  const on = disk && !disk.own ? named(disk.name) : "this Mac";
  const folder = folderOf(displayPath);
  return folder === null ? `on ${on}` : `in the folder “${named(folder)}” on ${on}`;
}

/** “Main”: a library by its file, which is all a person has to call it by. */
export function libraryName(displayPath: string, max?: number): string {
  const file = displayPath.split("/").at(-1) ?? "";
  return `“${named(file.replace(/\.squurllibrary$/i, "") || file, max)}”`;
}

export interface AwayWords {
  title: string;
  text: string;
}

export function awayWords(place: LibraryPlace): AwayWords {
  if (place.state === "disk_away") {
    return {
      title: place.disk
        ? `Your library is on ${named(place.disk.name)}`
        : "Your library’s disk is away",
      text: "Connect the disk, and it opens by itself. What the browser and the iPhone save until then is kept, and comes in when it opens.",
    };
  }
  return {
    title: "Your library is not where it was",
    text:
      place.found === "another_library"
        ? `There is another library ${whereabouts(place)}, and Squurl left it closed. Choose it if it is yours, or show Squurl where yours is.`
        : `It was ${whereabouts(place)}. Show Squurl where it is now, or put it back and it opens by itself.`,
  };
}

/** What becomes of the missing one when another library is opened. */
export function fromMissing(place: LibraryPlace): string {
  const other =
    place.state === "disk_away" && place.disk
      ? `The one on ${named(place.disk.name)} stays as it is`
      : "The missing one is not forgotten";
  return `${other}: once it can be opened, Settings › General leads back to it.`;
}

export function newLibraryText(place: LibraryPlace): string {
  return `It starts empty, on this Mac. ${fromMissing(place)}`;
}

export interface EarlierWords {
  title: string;
  detail: string;
  /** Asked before it is forgotten. */
  forget: { title: string; text: string };
}

/** “Main” on T7: a library by its file and its disk, which are all a person has to tell it by. */
export function earlierName({ displayPath, disk }: EarlierLibrary): string {
  return `${libraryName(displayPath)} on ${disk && !disk.own ? named(disk.name) : "this Mac"}`;
}

/** What opens each on the page for a missing library: two of one name are told apart by their folder. */
export function openWords(
  all: readonly EarlierLibrary[],
): { id: EarlierLibrary["id"]; label: string }[] {
  const names = all.map(earlierName);
  return all.map((one, i) => {
    const name = names[i] ?? "";
    const folder = folderOf(one.displayPath);
    const isAlone = names.indexOf(name) === names.lastIndexOf(name);
    const where = isAlone || folder === null ? "" : `, in “${named(folder)}”`;
    return { id: one.id, label: `Open ${name}${where}` };
  });
}

/** Its row in Settings › General. */
export function earlierWords(earlier: EarlierLibrary): EarlierWords {
  const { disk, there } = earlier;
  const name = earlierName(earlier);
  // Two can have the same name on the same disk.
  const folder = folderOf(earlier.displayPath);
  const inFolder = folder === null ? "" : `in the folder “${named(folder)}”`;
  const other = disk && !disk.own ? named(disk.name) : null;
  // Whether the disk is away, or only the library, is not said.
  const away = other
    ? `It is not there now. Connect ${other}, if it is away.`
    : `It is not ${inFolder || "where it was"} now.`;
  return {
    title: name,
    forget: {
      title: `Forget ${name}?`,
      text: "It stays where it is, with everything in it. Squurl no longer leads back to it.",
    },
    detail: there ? `It is ${inFolder || "there"}, and can be opened again.` : away,
  };
}
