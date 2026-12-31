// The page a board's picture and its PDF are drawn in (BRIDGE.md, "A board's picture" and "A board's
// PDF"). It has no bridge and asks for nothing: the shell hands it the board and takes the picture,
// or page after page, once it has answered.
import { type FilmLaid, layFilm, type MovieBoard } from "@squurl/app/board-film";
import { layPages, type PagesBoard, type PagesOut } from "@squurl/app/board-pages";
import { layStill, type StillBoard } from "@squurl/app/board-still";
import { macFittedUrl, macLiftedUrl, macMediaUrl } from "./media.ts";

/** Lays out the board given as JSON; answers with its size as JSON, `null` when it is empty. */
export async function lay(board: string): Promise<string> {
  // Behind the picture there is nothing: what it stands on is its own.
  document.documentElement.style.background = "transparent";
  document.body.style.margin = "0";
  const laid = await layStill(
    document.body,
    JSON.parse(board) as StillBoard,
    macMediaUrl,
    macLiftedUrl,
  );
  return JSON.stringify(laid);
}

let pages: PagesOut | null = null;

/** Gets the board given as JSON ready for its PDF; answers with its pages' titles as JSON. */
export function pagesOf(board: string): string {
  document.body.style.margin = "0";
  pages = layPages(document.body, JSON.parse(board) as PagesBoard, macMediaUrl, macLiftedUrl);
  return JSON.stringify(pages.titles);
}

/** Lays out one of them in place of the one before; answers with its size and links as JSON. */
export async function layPage(at: number): Promise<string> {
  if (!pages) throw new Error("no board");
  return JSON.stringify(await pages.lay(at));
}

let film: FilmLaid | null = null;

/** Gets the board given as JSON ready for its movie; answers with all that is seen in it as JSON. */
export function filmOf(board: string): string {
  // What lies over something that plays is drawn on nothing.
  document.documentElement.style.background = "transparent";
  document.body.style.margin = "0";
  film = layFilm(
    document.body,
    JSON.parse(board) as MovieBoard,
    macMediaUrl,
    macFittedUrl,
    macLiftedUrl,
  );
  return JSON.stringify(film?.film ?? null);
}

/** Lays out one of its still pieces in place of the one before. */
export async function layPiece(at: number): Promise<string> {
  if (!film) throw new Error("no board");
  await film.lay(at);
  return "true";
}
