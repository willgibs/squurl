// Which commands act on what is on screen: the palette lists them first while nothing is typed.
import type { PaletteCommand } from "./registry.ts";

export type Place =
  | "selection"
  | "item"
  | "board"
  | "boards"
  | "collections"
  | "collection"
  | "inbox"
  | "library";

const HERE: Record<Place, readonly string[]> = {
  selection: [
    "board.new",
    "selection.getPicture",
    "selection.maker",
    "selection.hide",
    "selection.trash",
    "selection.reveal",
    "selection.openFile",
    "selection.none",
  ],
  item: [
    "focus.page",
    "focus.pick",
    "focus.maker",
    "selection.getPicture",
    "focus.inspector",
    "selection.trash",
    "selection.reveal",
    "selection.openFile",
  ],
  board: ["board.present", "selection.all", "library.add", "board.new"],
  boards: ["board.new"],
  collections: ["collection.new"],
  collection: [
    "library.add",
    "view.search",
    "collection.saveHere",
    "board.new",
    "collection.saveFile",
  ],
  inbox: ["inbox.sort", "library.add", "view.search"],
  library: ["library.add", "view.search", "view.rediscover"],
};

/** `commands` with those of the place first, in the place's own order; the rest as they were. */
export function hereFirst(commands: readonly PaletteCommand[], place: Place): PaletteCommand[] {
  const first = HERE[place];
  const here = first.flatMap((id) => commands.filter((c) => c.id === id));
  return [...here, ...commands.filter((c) => !first.includes(c.id))];
}
