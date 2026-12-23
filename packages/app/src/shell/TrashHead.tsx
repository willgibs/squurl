import { type ReactElement, type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";
import { useGridScroll } from "./headScroll.ts";

/** Between the head's foot and the first cards. */
const HEAD_GAP = 20;

/**
 * The head of a Trash that holds boards: its line and Empty Trash…, and the boards in one row over
 * the items. It scrolls away with the grid, whose top inset is its height, as a collection's does.
 */
export function TrashHead(p: {
  line: ReactNode;
  action: ReactNode;
  area: RefObject<HTMLElement | null>;
  onRoom(px: number): void;
  children: ReactNode;
}): ReactElement {
  const { onRoom } = p;
  const head = useRef<HTMLElement>(null);
  useGridScroll(head, p.area);
  useLayoutEffect(() => {
    const el = head.current;
    if (!el) return;
    const measure = () => onRoom(el.offsetTop + el.offsetHeight + HEAD_GAP);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [onRoom]);
  return (
    <header ref={head} className="sq-shell-head sq-trash-head">
      <p className="sq-shell-view-line">
        {p.line}
        {p.action}
      </p>
      {p.children}
    </header>
  );
}
