// A board's cover: the board itself, small, drawn by the code that draws it when it is open, from
// the list's preview.
import type { Board, BoardItem, ItemID } from "@squurl/api/types";
import type { BoardPicture } from "@squurl/canvas";
import { type ReactElement, useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePart } from "../lazy.ts";
import { boardPart } from "../shell/parts.ts";
import type { BoardDrawing } from "./draw.tsx";
import { COVER_INSETS } from "./insets.ts";

export interface BoardCoverProps {
  board: Board;
  /** Every item the list's covers show. */
  items: ReadonlyMap<ItemID, BoardItem>;
  drawing: BoardDrawing | null;
  /** Asks for the records of what it shows, while it is near the view. */
  want(ids: readonly ItemID[]): void;
}

/** How far outside the page's view a cover counts as near enough to be drawn. */
const NEAR = "400px 0px";

export function BoardCover({ board, items, drawing, want }: BoardCoverProps): ReactElement {
  const el = useRef<HTMLSpanElement>(null);
  const part = usePart(boardPart);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const cover = el.current;
    if (!cover) return;
    if (typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const watch = new IntersectionObserver(([e]) => setNear(!!e?.isIntersecting), {
      rootMargin: NEAR,
    });
    watch.observe(cover);
    return () => watch.disconnect();
  }, []);

  const picture = useRef<BoardPicture | null>(null);
  useLayoutEffect(() => {
    const cover = el.current;
    if (!cover || !part || !drawing || !near) return;
    const size = () => ({ w: cover.clientWidth, h: cover.clientHeight });
    const p = new part.BoardPicture(cover, {
      draw: drawing.draw,
      size: size(),
      insets: COVER_INSETS,
      small: drawing.small,
      lifted: drawing.lifted,
    });
    picture.current = p;
    const watch = new ResizeObserver(() => p.resize(size()));
    watch.observe(cover);
    return () => {
      watch.disconnect();
      p.destroy();
      picture.current = null;
    };
  }, [part, drawing, near]);

  const { preview } = board;
  // After the effect above, so that a picture just made is given what it shows at once.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new picture needs it again.
  useLayoutEffect(() => {
    const shown = (preview ?? []).flatMap((n) => {
      const item = n.item?.itemId && items.get(n.item.itemId);
      return item ? [item] : [];
    });
    picture.current?.show(preview ?? [], shown);
    if (near) want(shown.map((i) => i.id));
  }, [preview, items, near, part, drawing, want]);

  return (
    <span
      ref={el}
      className="sq-board-cover"
      data-board-cover={board.id}
      data-blank={board.nodeCount === 0 || undefined}
      data-settling={near && (!part || !drawing) ? "" : undefined}
      aria-hidden="true"
    />
  );
}
