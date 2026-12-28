// What Boards says in toasts, kept apart so the wording is tested without a DOM.
import type { Board } from "@squurl/api/types";
import { displayName } from "../collections/names.ts";
import { BOARD_THINGS_MOST, plural } from "../shell/messages.ts";

type Named = Pick<Board, "name">;

export const createdBoard = (count: number): string =>
  count === 0 ? "Created a board" : `Added ${plural(count, "item")} to a new board`;
export const boardOfPicks = (count: number): string => `Made a board of ${plural(count, "pick")}`;
/** What a board of picks is called until somebody names it: as long as a name may be. */
export const picksName = (board: string): string => {
  const name = [...`Picks from ${board}`];
  return name.length > 200 ? `${name.slice(0, 199).join("")}…` : name.join("");
};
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

/** Someone else changed a text while it was typed in here. */
export const TEXT_PARTED = "Someone changed this text too, so yours is below it";
