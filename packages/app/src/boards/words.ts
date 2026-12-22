// What Boards says in toasts and on its pages, kept apart so the wording is tested without a DOM.
import { BOARD_TEXT_MAX, BOARD_WORDS_MAX } from "@squurl/api/limits";
import type { Board } from "@squurl/api/types";
import { displayName } from "../collections/names.ts";
import { BOARD_THINGS_MOST, daysLeft, plural } from "../shell/messages.ts";

type Named = Pick<Board, "name">;

export const NO_BOARDS_TITLE = "No boards yet";
export const NO_BOARDS_TEXT =
  "Arrange items together on a board. Start with an empty one, or select items and choose Add to Board.";

export const EMPTY_BOARD_TITLE = "Drag something here";
export const EMPTY_BOARD_TEXT = "From your library, Finder or your browser.";

/** In the panel beside a board, when the library holds nothing yet. */
export const EMPTY_LIBRARY_TITLE = "Your library is empty";
export const EMPTY_LIBRARY_TEXT = "What you drop on the board is saved here.";

export const createdBoard = (count: number): string =>
  count === 0 ? "Created a board" : `Added ${plural(count, "item")} to a new board`;
export const addedToBoard = (count: number, board: Named): string =>
  `Added ${plural(count, "item")} to ${displayName(board)}`;
export const renamedBoard = (was: Named, now: Named): string =>
  `Renamed ${displayName(was)} to ${displayName(now)}`;
export const trashedBoard = (board: Named): string => `Moved ${displayName(board)} to Trash`;
/** Another client did it: the board closes under the person's hands, so who did it is said. */
export const trashedByOther = (board: Named, who: string | undefined): string =>
  who ? `${who} moved ${displayName(board)} to Trash` : `${displayName(board)} was moved to Trash`;
export const goneBoard = (board: Named): string => `${displayName(board)} is no longer there`;
export const restoredBoard = (board: Named): string => `Restored ${displayName(board)}`;
export const deletedBoard = (board: Named): string => `Deleted ${displayName(board)} forever`;

/** Said before the core is asked: it refuses the whole of what does not fit. */
export const TOO_MANY = `A board holds at most ${BOARD_THINGS_MOST.toLocaleString("en-US")} things`;

/** What was pasted or typed on a board is longer than one text holds. */
export const textTooLong = (length: number, room: number): string => {
  const [text, all, many] = [BOARD_TEXT_MAX, BOARD_WORDS_MAX, length].map((n) =>
    n.toLocaleString("en-US"),
  );
  if (length > BOARD_TEXT_MAX)
    return `A text on a board holds at most ${text} characters, and this would be ${many}`;
  const most = `The texts on a board hold at most ${all} characters together`;
  return room <= 0
    ? `${most}, and this board is full`
    : `${most}, and there is room for ${room.toLocaleString("en-US")} more`;
};

/** Someone else changed a text while it was typed in here. */
export const TEXT_PARTED = "Someone changed this text too, so yours is below it";

/** The same of a board that holds some already, with how many more it takes. */
export const tooManyFor = (room: number): string =>
  room <= 0
    ? `${TOO_MANY}, and this one is full`
    : `Only ${plural(room, "more thing")} ${room === 1 ? "fits" : "fit"} on this board`;

/**
 * What is said once something from outside is on a board. It has landed under the person's eyes, so
 * only the rest is said: that it is in the library now, that it came out of the Trash, or that some
 * of it could not be saved. Null when there is nothing they cannot see.
 */
export function savedOnBoard(o: {
  saved: boolean;
  restored: number;
  failures: readonly string[];
}): { title: string; description?: string[] } | null {
  const [title, ...rest] = [
    ...(o.saved ? ["Saved to your library"] : []),
    ...(o.restored > 0 ? [`Restored ${plural(o.restored, "item")}`] : []),
    ...o.failures,
  ];
  if (title === undefined) return null;
  return { title, ...(rest.length > 0 ? { description: rest } : {}) };
}

/** What a cover's accessible name says after the board's own. */
export const thingsOn = (board: Pick<Board, "nodeCount">): string =>
  board.nodeCount === 0 ? "empty" : plural(board.nodeCount, "thing");

/** Beside the size of a board's picture, when a gray card stands in it. */
export const missingInPicture = (count: number): string =>
  `${plural(count, "file")} ${count === 1 ? "is" : "are"} missing`;
export const pictureSize = (width: number, height: number): string =>
  `PNG, ${width.toLocaleString("en-US")} × ${height.toLocaleString("en-US")}`;

const DAY = 86_400_000;

/**
 * When a board was changed last, as short as a cover has room for: "now", "5 min ago", "3 hr ago",
 * "yesterday", "Dec 18", and with its year once that is another one.
 */
export function editedWhen(at: string, now: Date): string {
  const then = new Date(at);
  const ms = now.getTime() - then.getTime();
  const min = Math.floor(ms / 60_000);
  if (min < 1) return "now";
  if (min < 60) return `${min} min ago`;
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (then.getTime() >= midnight) return `${Math.floor(min / 60)} hr ago`;
  if (then.getTime() >= midnight - DAY) return "yesterday";
  const year = then.getFullYear() === now.getFullYear() ? {} : { year: "numeric" as const };
  return then.toLocaleDateString("en-US", { month: "short", day: "numeric", ...year });
}

export const boardWait = (board: Board, now: number): string =>
  daysLeft(board.trashedAt, now) ?? "In the Trash";
