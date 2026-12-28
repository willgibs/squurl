// The inside of a stack says where one is: the Inbox, with the way back there, and the app the
// screenshots show; under it how many they are and when they were taken. It stands where a
// collection's name does, and scrolls away with the grid as that does.
import type { Item, ItemID } from "@squurl/api/types";
import { Button, dayAndTime } from "@squurl/ui";
import {
  type ReactElement,
  type RefObject,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import { TAKE_APART } from "../collections/itemMenuRows.ts";
import type { GridHandle } from "../grid/index.ts";
import { onResize } from "../resize.ts";
import { HeadName } from "../shell/HeadName.tsx";
import { useGridScroll } from "../shell/headScroll.ts";
import { onlyFirstReturn } from "../shell/keys.ts";
import { cleanName } from "../shell/labels.ts";
import { plural } from "../shell/messages.ts";
import type { OpenRun } from "./runs.ts";

/** Between the head's foot and the first cards. */
const HEAD_GAP = 22;

export function RunHead(p: {
  run: OpenRun;
  grid: RefObject<GridHandle<ItemID, Item> | null>;
  /** The grid's area, whose scroller the head moves with. */
  area: RefObject<HTMLElement | null>;
  /** The grid's top inset the head needs, before paint. */
  onRoom(px: number): void;
  onBack(): void;
  onTakeApart(): void;
}): ReactElement {
  const { run, onRoom } = p;
  const head = useRef<HTMLElement>(null);
  useGridScroll(head, p.area);
  useLayoutEffect(() => {
    const el = head.current;
    if (!el) return;
    return onResize([el], () => onRoom(el.offsetTop + el.offsetHeight + HEAD_GAP));
  }, [onRoom]);

  const taken = useTaken(p.grid, run.ids[0]);
  const facts = [
    plural(run.ids.length, "screenshot"),
    ...(taken ? [dayAndTime(taken, Date.now())] : []),
  ];
  // The focus goes with what was pressed: on to the card the stack is again, or to its first one.
  const thenGrid = (act: () => void) => () => {
    act();
    requestAnimationFrame(() => p.grid.current?.focus());
  };
  return (
    <header ref={head} className="sq-shell-head" data-run="">
      <HeadName
        up={{
          name: "Inbox",
          way: (words) => (
            <button type="button" className="sq-unbutton" tabIndex={0} onClick={thenGrid(p.onBack)}>
              {words}
            </button>
          ),
        }}
      >
        {cleanName(run.app) || "Screenshots"}
      </HeadName>
      <div className="sq-shell-head-facts">
        <span>{facts.join(" · ")}</span>
        <Button
          variant="neutral"
          size="sm"
          className="sq-shell-head-act"
          onKeyDown={onlyFirstReturn}
          onClick={(e) => e.detail <= 1 && thenGrid(p.onTakeApart)()}
        >
          {TAKE_APART}
        </Button>
      </div>
    </header>
  );
}

/** When the first of them was taken, once the grid has its record. */
function useTaken(
  grid: RefObject<GridHandle<ItemID, Item> | null>,
  id: ItemID | undefined,
): string | undefined {
  const ctl = grid.current?.controller;
  return useSyncExternalStore(
    (fn) => ctl?.subscribe(fn) ?? (() => {}),
    () => (id === undefined ? undefined : ctl?.records?.get(id)?.capturedAt),
  );
}
