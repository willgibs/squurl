// What an open board says. The toasts and the Boards page have words.ts.
import { BOARD_TEXT_MAX, BOARD_WORDS_MAX } from "@squurl/api/limits";
import type { Board } from "@squurl/api/types";
import { daysLeft, plural } from "../shell/messages.ts";
import { TOO_MANY } from "./words.ts";

export const EMPTY_BOARD_TITLE = "Drag something here";

export const EMPTY_BOARD_TEXT = "From your library, Finder or your browser.";

/** In the panel beside a board, when the library holds nothing yet. */
export const EMPTY_LIBRARY_TITLE = "Your library is empty";

export const EMPTY_LIBRARY_TEXT = "What you drop on the board is saved here.";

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

/** Beside the size of a board's picture, when a gray card stands in it. */
export const missingInPicture = (count: number): string =>
  `${plural(count, "file")} ${count === 1 ? "is" : "are"} missing`;

export const pictureSize = (width: number, height: number): string =>
  `PNG, ${width.toLocaleString("en-US")} × ${height.toLocaleString("en-US")}`;

export const boardWait = (board: Board, now: number): string =>
  daysLeft(board.trashedAt, now) ?? "In the Trash";
