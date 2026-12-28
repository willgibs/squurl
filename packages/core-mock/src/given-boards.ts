// The boards of a library given whole (MockOptions.library). They are rows from the start, as if
// made before the window opened: nothing in the activity list says they were.
import {
  BOARD_GAP_DEFAULT,
  type BoardLayoutName,
  boundsOf,
  type LayoutBox,
  newItem,
  placeNew,
} from "@squurl/api/board-layout";
import { captionLength } from "@squurl/api/board-take";
import type {
  BoardCorner,
  BoardID,
  BoardNodeText,
  BoardTake,
  ItemID,
  NodeID,
} from "@squurl/api/types";
import type { BoardNodeRow } from "./board-rows.ts";
import type { UlidFactory } from "./ids.ts";
import type { Tables } from "./store.ts";

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface GivenBoard {
  name: string;
  /** How long before the library opens it was made, in ms. */
  age: number;
  /** Blocks of pictures, by their file names, each laid out as boards.addItems lays them. */
  blocks: {
    layout: BoardLayoutName;
    at: { x: number; y: number };
    pictures: string[];
    /** The pictures this many times the size boards.addItems gives them. Default 1. */
    scale?: number;
    /** The title of a frame around the block. */
    frame?: string;
  }[];
  /** What some of its pictures are there for, by their file names: their captions. */
  takes?: Record<string, BoardTake>;
  /** Sans, medium, regular and left aligned unless said. */
  words?: (Box & { text: string } & Partial<Omit<BoardNodeText, "text">>)[];
  colors?: (Box & { color: string })[];
  arrows?: (Box & { start: BoardCorner; bend?: number })[];
}

/** An item a board may show: its id and its picture's size. */
export interface GivenPicture {
  id: ItemID;
  width: number;
  height: number;
}

export function seedBoards(
  tables: Tables,
  ids: UlidFactory,
  boards: readonly GivenBoard[],
  pictures: ReadonlyMap<string, GivenPicture>,
  now: number,
): void {
  for (const given of boards) {
    const at = now - given.age;
    const boardId = ids.make("brd", at) as BoardID;
    tables.board.set(boardId, {
      id: boardId,
      name: given.name,
      createdAt: at,
      updatedAt: at,
      stamp: 0,
      rev: 0,
    });
    let z = 0;
    const add = (node: Omit<BoardNodeRow, "id" | "boardId" | "z" | "rev">): NodeID => {
      const id = ids.make("nod", at) as NodeID;
      z++;
      tables.board_node.set(id, { ...node, id, boardId, z, rev: 0 });
      return id;
    };
    for (const block of given.blocks) {
      const shown = block.pictures.map((file) => {
        const picture = pictures.get(file);
        if (!picture) throw new Error(`no picture "${file}" for board "${given.name}"`);
        return { ...picture, take: given.takes?.[file] };
      });
      const { boxes } = placeNew(
        block.layout,
        shown.map((p) => {
          const { ratio, area } = newItem(p.width, p.height);
          return {
            ratio,
            area: area * (block.scale ?? 1) ** 2,
            ...(p.take ? { caption: captionLength(p.take) } : {}),
          };
        }),
        BOARD_GAP_DEFAULT,
        { at: block.at },
      );
      const frameId =
        block.frame === undefined
          ? undefined
          : add({ ...around(boundsOf(boxes) as LayoutBox), frame: { title: block.frame } });
      shown.forEach((picture, i) => {
        add({
          ...(boxes[i] as LayoutBox),
          ...(frameId ? { frameId } : {}),
          itemId: picture.id,
          item: {},
          ...(picture.take ? { take: picture.take } : {}),
        });
      });
    }
    for (const { x, y, w, h, text, ...style } of given.words ?? []) {
      add({
        x,
        y,
        w,
        h,
        text: {
          text,
          face: "sans",
          size: "m",
          bold: false,
          align: "left",
          muted: false,
          ...style,
        },
      });
    }
    for (const { color, ...box } of given.colors ?? []) add({ ...box, color: { color } });
    for (const { start, bend = 0, ...box } of given.arrows ?? []) {
      add({ ...box, arrow: { start, bend } });
    }
  }
}

/** A frame's box: a gap outside what it holds. */
function around({ x, y, w, h }: LayoutBox): LayoutBox {
  const gap = BOARD_GAP_DEFAULT;
  return { x: x - gap, y: y - gap, w: w + gap * 2, h: h + gap * 2 };
}
