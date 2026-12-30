// What the Boards page and an open board say. The toasts have words.ts.
import { dateLocale } from "@squurl/api/date-locale";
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
  /** The collection it went to. */
  into?: string | undefined;
  restored: number;
  failures: readonly string[];
}): { title: string; description?: string[] } | null {
  const [title, ...rest] = [
    ...(o.saved ? [`Saved to ${o.into ?? "your library"}`] : []),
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

const MB = 1_000_000;

/** What the panel says of a PDF: its pages, and how large the file is once it is made. */
export function pdfSize(pages: number, bytes?: number): string {
  const said = plural(pages, "page");
  if (bytes === undefined) return `PDF, ${said}`;
  const size =
    bytes < MB ? "less than 1 MB" : `${(bytes / MB).toFixed(bytes < 10 * MB ? 1 : 0)} MB`;
  return `PDF, ${said}, ${size}`;
}

/** While it is made: which page is being drawn. */
export const makingPDF = (drawn: { done: number; of: number } | null): string =>
  drawn && drawn.of > 1
    ? `Making page ${Math.min(drawn.done + 1, drawn.of)} of ${drawn.of}…`
    : "Making the PDF…";

/** What is on no page. */
export const outsideFrames = (count: number, made: "PDF" | "movie"): string =>
  `${plural(count, "thing")} outside the frames ${count === 1 ? "is" : "are"} not in the\u00a0${made}.`;

/** What the credits will not say, before the PDF is saved. */
export function withoutMaker(without: number, of: number, listed: number): string {
  if (listed === 0) return "Nothing on these pages has a maker or a site.";
  if (without === of) return "Nothing on these pages has a maker.";
  return without > 0
    ? `${without.toLocaleString("en-US")} of ${plural(of, "item")} ${without === 1 ? "has" : "have"} no maker.`
    : "";
}

export const tooManyPages = (pages: number, most: number): string =>
  `A PDF has ${most} pages at most, and this one would have ${pages}.`;

/** "42 seconds", "1 min 12 s". */
export function movieTime(seconds: number): string {
  const all = Math.max(1, Math.round(seconds));
  const [min, s] = [Math.floor(all / 60), all % 60];
  return min === 0 ? plural(s, "second") : s === 0 ? `${min} min` : `${min} min ${s} s`;
}

/** What the panel says of a movie before it is made: about how large, in steps of five past ten. */
export function movieSize(seconds: number, bytes: number): string {
  const mb = bytes / MB;
  const about = mb < 10 ? Math.max(1, Math.round(mb)) : Math.round(mb / 5) * 5;
  return `MP4, ${movieTime(seconds)}, about ${about} MB`;
}

export const makingMovie = (drawn: { done: number; of: number } | null): string =>
  drawn && drawn.of > 0
    ? `Making the movie, ${Math.min(99, Math.floor((100 * drawn.done) / drawn.of))}%`
    : "Making the movie…";

export const movieTooLong = (seconds: number, most: number): string =>
  `A movie has ${plural(most / 60, "minute")} at most, and this one would have ${movieTime(Math.ceil(seconds))}.`;

/** What was to play and cannot. */
export const standStill = (count: number): string =>
  `${plural(count, "item")} cannot be played and ${count === 1 ? "stands" : "stand"} still`;

/** What a person has hidden in the library and still shows on the board, before it leaves the app. */
export const includesHidden = (count: number): string => `Includes ${plural(count, "hidden item")}`;

export const boardWait = (board: Board, now: number): string =>
  daysLeft(board.trashedAt, now) ?? "In the Trash";

export const NO_BOARDS_TITLE = "No boards yet";

export const NO_BOARDS_TEXT =
  "Arrange items together on a board. Start with an empty one, or select items and choose Add to Board.";

/** What a cover's accessible name says after the board's own. */
export const thingsOn = (board: Pick<Board, "nodeCount">): string =>
  board.nodeCount === 0 ? "empty" : plural(board.nodeCount, "thing");

export const SHOW_HELP =
  "The right arrow key goes on, the left one back. P picks what is shown, or takes the pick away. Escape stops presenting.";

/** What the small sign says as the key is pressed, and a screen reader after the stop's own name. */
export const PICKED = "Picked";
export const NOT_PICKED = "Not picked";

export const picksCount = (count: number): string => plural(count, "pick");

/** What a screen reader says as the picks stand together. */
export const showPicks = (count: number): string =>
  `${picksCount(count)}. B makes a board of ${count === 1 ? "it" : "them"}, the left arrow key goes back.`;

/** One of them. */
export const pickName = (title: string | null, step: number): string =>
  `${title ?? "Untitled frame"}${step > 0 ? `, part ${step}` : ""}`;

/** What a screen reader says of each stop as a board is presented. */
export const showStop = (
  title: string | null,
  at: number,
  of: number,
  /** Along a very long frame, which goes on being the same one of so many. */
  part?: { at: number; of: number },
): string =>
  `${title ?? "Untitled frame"}, ${at} of ${of}${part ? `, part ${part.at} of ${part.of}` : ""}`;

/** The same once more, for a step past either end. */
export const showEnd = (stop: string, last: boolean): string =>
  `${stop}. ${last ? "This is the last one." : "This is the first one."}`;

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
  return then.toLocaleDateString(dateLocale(), { month: "short", day: "numeric", ...year });
}
