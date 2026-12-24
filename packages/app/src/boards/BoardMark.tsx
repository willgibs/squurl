// A board at the size of an icon, for the sidebar and the menus: its largest picture with the next
// two beside it, or alone. A collection's mark is one picture; this is an arrangement, so the two are
// told apart at a glance.
import type { Board, BoardItem, BoardNode, ItemID } from "@squurl/api/types";
import { blank, PICTURE_KINDS, recognized, tileOf } from "@squurl/data";
import { Icon, PictureMark } from "@squurl/ui";
import { LayoutDashboard } from "lucide-react";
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

/** A picture this much smaller than the largest is no part of what one sees of the board. */
const BESIDE = 1 / 5;

const area = (n: BoardNode) => n.w * n.h;

/**
 * The things of a board's preview that its mark shows, the largest first: three, or the largest
 * alone where fewer would be recognized beside it. Pictures that are not nearly white or black; else
 * the page or the pale or black picture with the most color; else its colors.
 */
export function markThings(
  preview: readonly BoardNode[],
  items: ReadonlyMap<ItemID, BoardItem>,
): BoardNode[] {
  const itemOf = (n: BoardNode) => {
    const item = n.item?.itemId ? items.get(n.item.itemId) : undefined;
    // A note, or a link without a picture, has nothing to show.
    return item && item.trashedAt === undefined && item.width > 0 ? item : undefined;
  };
  const seen = new Set<string>();
  const once = (n: BoardNode) => {
    const what = n.item?.itemId ?? n.id;
    return !seen.has(what) && seen.add(what);
  };
  const largest = (a: BoardNode, b: BoardNode) => area(b) - area(a) || (a.id < b.id ? -1 : 1);
  const good = preview
    .filter((n) => {
      const item = itemOf(n);
      return item && PICTURE_KINDS.includes(item.kind) && !blank(item.color ?? 0);
    })
    .sort(largest)
    .filter(once);
  const color = (n: BoardNode) => recognized(itemOf(n) ?? {});
  const things =
    good.length > 0
      ? good
      : preview
          .filter(itemOf)
          .sort((a, b) => color(b) - color(a) || largest(a, b))
          .slice(0, 1);
  if (things.length === 0) things.push(...preview.filter((n) => n.color).sort(largest));
  const least = things[0] ? area(things[0]) * BESIDE : 0;
  const shown = things.filter((n) => area(n) >= least).slice(0, 3);
  return shown.length < 3 ? shown.slice(0, 1) : shown;
}

const nothing = () => () => {};
const hex = (c: number): string => `#${c.toString(16).padStart(6, "0")}`;

export function BoardMark({ board }: { board: Board }): ReactElement {
  const { items, drawing, want } = useContext(BoardMarksContext);
  const { preview } = board;
  const things = useMemo(() => markThings(preview ?? [], items), [preview, items]);
  // Drawn again as records come.
  useSyncExternalStore(drawing?.subscribe ?? nothing, () => drawing?.version ?? 0);
  const shown = things.map((node) => {
    const item = node.item?.itemId ? items.get(node.item.itemId) : undefined;
    return { node, item, src: item && drawing ? drawing.small(item) : null };
  });
  const unknown = useRef<readonly ItemID[]>([]);
  unknown.current = drawing ? shown.flatMap((s) => (s.item && !s.src ? [s.item.id] : [])) : [];
  const asks = unknown.current.join();
  useEffect(() => {
    if (asks) want(unknown.current);
  }, [asks, want]);
  if (shown.length === 0)
    return preview?.length ? <PictureMark words /> : <PictureMark icon={EMPTY} />;
  return (
    <span className="sq-picture-mark sq-board-mark" aria-hidden="true">
      {shown.map(({ node, item, src }) => {
        const color =
          node.color?.color ?? (item?.color === undefined ? undefined : hex(item.color));
        const style = color
          ? { background: color, objectFit: tileOf(item?.color) ? ("contain" as const) : undefined }
          : undefined;
        return src ? (
          <img key={node.id} src={src} alt="" draggable={false} decoding="async" style={style} />
        ) : (
          <span key={node.id} style={style} />
        );
      })}
    </span>
  );
}

const EMPTY = <Icon icon={LayoutDashboard} size={16} />;
