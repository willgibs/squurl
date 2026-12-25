import type { Board, BoardID, Collection, Item, ItemID, KeptSearch } from "@squurl/api/types";
import { modalOpen } from "@squurl/ui";
import { type RefObject, useCallback, useEffect, useRef } from "react";
import { DRAG_OUT_MAX, dragOutSaves } from "../grid/drop.ts";
import {
  type DragStackHandle,
  followDrop,
  type GridHandle,
  type ItemDragSession,
  type ItemDragStart,
} from "../grid/index.ts";
import type { HostServices } from "../host.ts";
import { useEvent } from "./hooks.ts";
import { errorText, missingWords } from "./messages.ts";
import { dropLabel, type RailDrop, railDrop } from "./Rail.tsx";
import type { Act } from "./useItemActions.ts";
import type { GridSelection } from "./useSelection.ts";
import type { Toast } from "./useUndoLog.ts";

/** The row a drag brought stays so long after it: a drop that hides something keeps the row. */
const AFTER_MS = 800;

/** The save on the stage starts to be dragged: its picture, and where the pointer holds it. */
export type StageDrag = (
  item: Item,
  held: Pick<ItemDragStart<ItemID>, "pictures" | "grab">,
  e: PointerEvent,
) => ItemDragSession;

/** What is dragged, from the grid or from the stage. */
interface Dragged extends Pick<ItemDragStart<ItemID>, "id" | "pictures" | "grab"> {
  count: number;
  /** The pressed save goes last and is named, so it stays on top of the system's picture. */
  ids(): ItemID[];
  records(
    ids: readonly ItemID[],
    failed: (error: unknown) => void,
  ): Promise<ReadonlyMap<ItemID, Item>>;
  /** What in the window can take it. */
  targets: boolean;
}

export interface DragOut {
  /** The grid's drag starts. */
  onStart(info: ItemDragStart<ItemID>, e: PointerEvent): ItemDragSession | undefined;
  /**
   * The save on the stage is dragged, to another app only: nothing in the window takes it there.
   * Absent where the host cannot carry it.
   */
  onStageDrag: StageDrag | undefined;
  /** What travels with the pointer (DragStack). */
  stack: RefObject<DragStackHandle | null>;
  /**
   * A drag of our own is out of the window, as of the call: until the host answers, or the next
   * press in the page, one that comes back is no drop.
   */
  isOut(): boolean;
  /** Takes out something of our own that is no card, such as a board's picture. */
  carry<T>(drag: () => Promise<T>): Promise<T>;
}

/**
 * Dragging saves from the grid: onto the rail (a collection, a board, Hidden or Trash), where the
 * drop is the built action with its toast, or out of the window through the host. The save on the
 * stage goes out of the window alone.
 */
export function useDragOut(o: {
  grid: RefObject<GridHandle<ItemID, Item> | null>;
  selection: GridSelection;
  collections: readonly Collection[];
  boards: readonly Board[];
  searches: readonly KeptSearch[];
  addToBoard(id: BoardID, ids: ItemID[]): void;
  /** Gives them what a kept search asks for, if it can be given. */
  giveTo(kept: KeptSearch, ids: ItemID[]): void;
  dragOut: HostServices["dragOut"];
  isMissing(id: ItemID): boolean;
  /** Items are being dragged; and no more, a moment after: what took them has changed by then. */
  onDragging(on: boolean): void;
  act: Act;
  toast: Toast;
}): DragOut {
  const { grid, selection, dragOut, isMissing, act, toast } = o;
  const addToBoard = useEvent(o.addToBoard);
  const giveTo = useEvent(o.giveTo);
  const labelOf = useEvent((d: RailDrop, count: number) => dropLabel(d, count, o.collections));
  const { idsIn, records: recordsOf } = selection;
  const stack = useRef<DragStackHandle>(null);
  const { onDragging } = o;
  const after = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(after.current), []);
  const out = useRef(false);
  useEffect(() => {
    const clear = () => {
      out.current = false;
    };
    window.addEventListener("pointerdown", clear, { capture: true });
    return () => window.removeEventListener("pointerdown", clear, { capture: true });
  }, []);
  const carry = useCallback<DragOut["carry"]>((drag) => {
    out.current = true;
    return drag().finally(() => {
      out.current = false;
    });
  }, []);
  // The collections as they are when the drag passes over them, not as it started.
  const dropOn = useEvent((el: HTMLElement | null) =>
    el ? railDrop(el.dataset.drop, o.collections, o.boards, o.searches) : null,
  );

  const begin = useCallback(
    (dragged: Dragged, e: PointerEvent): ItemDragSession => {
      const { id, count, ids, records: recordsOf, pictures, grab, targets } = dragged;
      // Over the rail what travels is drawn small, and its words start clear of the rail.
      // It is looked for at each move: in a narrow window it comes with the drag.
      const railAt = () => document.querySelector(".sq-shell-rail")?.getBoundingClientRect();
      const inRail = (x: number, y: number) => {
        const rail = railAt();
        return !!rail && x >= rail.left && x <= rail.right && y >= rail.top && y <= rail.bottom;
      };
      let saidTooMany = false;
      let saidMissing = false;
      // A read of the records that failed (then nothing may leave the window), said once.
      let unread: { error: unknown } | null = null;
      let saidUnread = false;
      const readFailed = (error: unknown) => {
        unread = { error };
      };
      // What a drag out would carry is read now, while the pointer is still in the window: a
      // save whose record the grid has not loaded (off screen) is fetched, so a link goes as a
      // link and a note as its text, never as a missing original.
      const known = dragOut && count <= DRAG_OUT_MAX ? recordsOf(ids(), readFailed) : undefined;
      // What nothing in the window can take brings no sidebar.
      if (targets) {
        clearTimeout(after.current);
        onDragging(true);
      }
      const over = () => {
        stack.current?.end();
        if (targets) after.current = setTimeout(() => onDragging(false), AFTER_MS);
      };
      stack.current?.start({
        pictures,
        count,
        grab,
        x: e.clientX,
        y: e.clientY,
        labelFrom: () => (railAt()?.right ?? 0) + 10,
      });
      return followDrop(document, {
        move(x, y, target) {
          const d = targets ? dropOn(target) : null;
          stack.current?.move(x, y, d ? labelOf(d, count) : null, inRail(x, y));
        },
        drop(target) {
          over();
          const d = targets ? dropOn(target) : null;
          // A consent panel that appeared mid-drag owns the window: the drop does nothing.
          if (!d || modalOpen()) return;
          if (d.kind === "board") addToBoard(d.id, ids());
          else if (d.kind === "search") giveTo(d.kept, ids());
          else void act(d, ids());
        },
        cancel: over,
        out() {
          if (!dragOut) return undefined;
          if (count > DRAG_OUT_MAX) {
            if (!saidTooMany) toast(`Drag out up to ${DRAG_OUT_MAX} items at a time.`);
            saidTooMany = true;
            return undefined;
          }
          // A save whose file is missing is left out; when every one is, that is said, once.
          const all = ids();
          const order = all.filter((id) => !isMissing(id));
          if (order.length === 0) {
            if (!saidMissing) toast(missingWords(all.length));
            saidMissing = true;
            return undefined;
          }
          const records = known ?? recordsOf(order, readFailed);
          return () => {
            carry(() =>
              records.then((r) => dragOut({ ...dragOutSaves(order, (of) => r.get(of), id), grab })),
            ).catch(() => {
              // The records could not be read and nothing left the window: say so, once.
              const why = unread;
              if (why && !saidUnread) toast(`Could not drag: ${errorText(why.error)}`);
              if (why) saidUnread = true;
            });
          };
        },
      });
    },
    [dropOn, act, addToBoard, giveTo, labelOf, dragOut, toast, isMissing, carry, onDragging],
  );
  const onStart = useCallback<DragOut["onStart"]>(
    (info, e) =>
      begin(
        {
          id: info.id,
          count: info.selection.size(grid.current?.controller.total ?? 0),
          ids: () => [...idsIn(info.selection).filter((id) => id !== info.id), info.id],
          records: recordsOf,
          pictures: info.pictures,
          grab: info.grab,
          targets: true,
        },
        e,
      ),
    [begin, grid, idsIn, recordsOf],
  );
  const onStageDrag = useCallback<StageDrag>(
    (item, held, e) =>
      begin(
        {
          ...held,
          id: item.id,
          count: 1,
          ids: () => [item.id],
          records: async () => new Map([[item.id, item]]),
          targets: false,
        },
        e,
      ),
    [begin],
  );
  const isOut = useCallback(() => out.current, []);
  return { onStart, onStageDrag: dragOut && onStageDrag, stack, isOut, carry };
}
