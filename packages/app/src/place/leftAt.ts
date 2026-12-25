import type { LibraryID } from "@squurl/api/types";
import type { InitialState } from "../shell/Shell.tsx";
import type { WhereItIs } from "./usePlace.ts";

/** Where the person stood when the library went, for this run of the app. */
export interface LeftAt {
  libraryId: LibraryID;
  /** The library's path as the app shows it. */
  displayPath: string;
  start: InitialState;
}

/** The path on its disk: a disk that comes back can be mounted under another name. */
const onDisk = (path: string): string => path.replace(/^\/Volumes\/[^/]+/, "");

/**
 * Where a window begins: where the person stood, when the library in `where` is the one they stood
 * in. Its id is not known before it is asked, and the window looks at that as soon as it is; until
 * then the same path is as good as the same library.
 */
export function startAgain(left: LeftAt | null, where: WhereItIs | null): LeftAt | null {
  if (!left || where?.place.state !== "open") return null;
  return onDisk(left.displayPath) === onDisk(where.place.displayPath) ? left : null;
}
