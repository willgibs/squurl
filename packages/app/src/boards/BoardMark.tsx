// A board at the size of an icon, for the sidebar and the menus: its first corner with its pictures
// where they stand. A collection's mark is one picture; this is an arrangement, so the two are told
// apart at a glance.
import type { Board, BoardItem, BoardNode, ItemID } from "@squurl/api/types";
import {
  createContext,
  type ReactElement,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import type { BoardDrawing } from "./draw.tsx";

export interface BoardMarks {
  /** Every item the list's covers show. */
  items: ReadonlyMap<ItemID, BoardItem>;
  drawing: BoardDrawing | null;
  /** Asks for records: an item whose picture cannot be told from what the list says. */
  want(ids: readonly ItemID[]): void;
}

/** What marks are drawn from: the boards of the library the shell shows. */
export const BoardMarksContext = createContext<BoardMarks>({
  items: new Map(),
  drawing: null,
  want: () => {},
});

const SIDE = 18;
const PAD = 2;
const GAP = 0.6;
/** The usual thing's longer side: a board of many shows its first corner, not dust. */
const LEAST = 6;
const LARGEST = 11;
const MOST = 9;

export interface MarkShape {
  node: BoardNode;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The things of a board's preview that its mark shows, and where. */
export function markShapes(preview: readonly BoardNode[]): MarkShape[] {
  const things = preview.filter((n) => n.item || n.color);
  const [any] = things;
  if (!any) return [];
  const left = Math.min(...things.map((n) => n.x));
  const top = Math.min(...things.map((n) => n.y));
  const w = Math.max(...things.map((n) => n.x + n.w)) - left;
  const h = Math.max(...things.map((n) => n.y + n.h)) - top;
  // The thing nearest the board's top left corner, which is where a board begins.
  const first = things.reduce((a, b) => (b.x + b.y < a.x + a.y ? b : a), any);
  const sides = things.map((n) => Math.max(n.w, n.h)).sort((a, b) => a - b);
  const usual = sides[sides.length >> 1] ?? 1;

  const at = (k: number): MarkShape[] => {
    // A side that fits is centered; one that does not starts at the first thing and is cut.
    const along = (least: number, side: number, start: number) =>
      side * k <= SIDE - PAD ? (SIDE - side * k) / 2 - least * k : PAD - start * k;
    const dx = along(left, w, first.x);
    const dy = along(top, h, first.y);
    const round = (v: number) => Math.round(v * 4) / 4;
    return things
      .map((node) => ({
        node,
        x: round(dx + node.x * k),
        y: round(dy + node.y * k),
        w: Math.max(1, round(node.w * k - GAP)),
        h: Math.max(1, round(node.h * k - GAP)),
      }))
      .filter((s) => seen(s.x, s.w) >= s.w / 2 && seen(s.y, s.h) >= s.h / 2)
      .sort((a, b) => a.x + a.y - b.x - b.y)
      .slice(0, MOST);
  };
  const whole = (SIDE - 2 * PAD) / Math.max(w, h, 1);
  if (whole * usual >= LEAST) return at(whole);
  // The size at which the corner is fullest, less than half a thing never standing at its edge. It
  // is an arrangement that is shown, so fewer than four things count for less.
  let best: MarkShape[] = [];
  let fullest = 0;
  for (let side = LEAST; side <= LARGEST; side += 0.5) {
    const shapes = at(side / usual);
    const area = shapes.reduce((sum, s) => sum + seen(s.x, s.w) * seen(s.y, s.h), 0);
    const full = area * Math.min(4, shapes.length);
    if (full > fullest * 1.02) [best, fullest] = [shapes, full];
  }
  return best;
}

/** How much of a length that starts at `at` is inside the mark. */
const seen = (at: number, length: number): number =>
  Math.max(0, Math.min(SIDE, at + length) - Math.max(0, at));

const nothing = () => () => {};
const hex = (c: number): string => `#${c.toString(16).padStart(6, "0")}`;

export function BoardMark({ board }: { board: Board }): ReactElement {
  const { items, drawing, want } = useContext(BoardMarksContext);
  const { preview } = board;
  const shapes = useMemo(() => markShapes(preview ?? []), [preview]);
  // Drawn again as records come.
  useSyncExternalStore(drawing?.subscribe ?? nothing, () => drawing?.version ?? 0);
  const shown = shapes.map((s) => {
    const item = s.node.item?.itemId ? items.get(s.node.item.itemId) : undefined;
    return { ...s, item, src: item && drawing ? drawing.small(item) : null };
  });
  const unknown = useRef<readonly ItemID[]>([]);
  unknown.current = drawing ? shown.flatMap((s) => (s.item && !s.src ? [s.item.id] : [])) : [];
  const asks = unknown.current.join();
  useEffect(() => {
    if (asks) want(unknown.current);
  }, [asks, want]);
  return (
    <span className="sq-picture-mark sq-board-mark" aria-hidden="true">
      {shown.map(({ node, x, y, w, h, item, src }) => {
        const color =
          node.color?.color ?? (item?.color === undefined ? undefined : hex(item.color));
        const style = {
          left: x,
          top: y,
          width: w,
          height: h,
          ...(color ? { background: color } : {}),
        };
        return src ? (
          <img key={node.id} src={src} alt="" draggable={false} decoding="async" style={style} />
        ) : (
          <span key={node.id} style={style} />
        );
      })}
    </span>
  );
}
