// The page a board's picture is drawn in (BRIDGE.md, "A board's picture"). It has no bridge and
// asks for nothing: the shell hands it the board and takes the picture once it has answered.
import { layStill, type StillBoard } from "@squurl/app/board-still";
import { macMediaUrl } from "./media.ts";

/** Lays out the board given as JSON; answers with its size as JSON, `null` when it is empty. */
export async function lay(board: string): Promise<string> {
  const laid = await layStill(document.body, JSON.parse(board) as StillBoard, macMediaUrl);
  return JSON.stringify(laid);
}
