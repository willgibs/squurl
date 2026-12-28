// What only the Boards page, an open board, a picture of one or the boards in the Trash need, with
// the canvas engine: one chunk, fetched just after the first frame (../shell/parts.ts).
export { BoardPicture } from "@squurl/canvas";
export type { BesideLibrary, BoardPanel } from "./BoardLibrary.tsx";
export { BoardPage, showItem } from "./BoardPage.tsx";
export { BoardsView } from "./BoardsView.tsx";
export { boardDrawing } from "./draw.tsx";
export { boardKey } from "./keys.ts";
export { withThings } from "./picks.ts";
export { BoardSession } from "./session.ts";
export { TrashedBoards } from "./TrashedBoards.tsx";
export { throughBoard } from "./way.ts";
