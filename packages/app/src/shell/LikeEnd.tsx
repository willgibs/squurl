// The line at the end of a "More like this" grid (round 14, R14-1 A, w4): what is shown, and
// "Show 50 more" while the core may have more. It sits 32 px under the last cards, inside the
// grid's own scroller, so it scrolls with them and adds its own room at the foot.
import type { LikeEnd } from "@squurl/data";
import { Button } from "@squurl/ui";
import { type ReactElement, type RefObject, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";

/** The grid's bottom inset (the shell's PAD): the line's place is measured from the cards. */
const GRID_PAD = 16;

export function LikeEndLine({
  end,
  area,
  onMore,
}: {
  end: LikeEnd;
  area: RefObject<HTMLElement | null>;
  onMore(limit: number): void;
}): ReactElement | null {
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const [top, setTop] = useState(0);
  // The grid's spacer is as tall as its cards and insets; the line goes under it.
  useLayoutEffect(() => {
    const el = area.current?.querySelector<HTMLElement>(".sq-shell-grid") ?? null;
    setScroller(el);
    const spacer = el?.querySelector<HTMLElement>(":scope > .sq-grid-spacer");
    if (!spacer) return;
    const measure = () => setTop(spacer.offsetHeight - GRID_PAD + 32);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(spacer);
    return () => ro.disconnect();
  });
  if (!scroller) return null;
  const more = end.more;
  return createPortal(
    <div className="sq-shell-like-end" style={{ top }} role="status">
      <p>{end.text}</p>
      {more !== null ? (
        <Button
          variant="neutral"
          size="sm"
          onClick={(e) => e.detail <= 1 && onMore(more)}
          // A held Return asks once, as the built buttons do.
          onKeyDown={(e) => {
            if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
          }}
        >
          Show 50 more
        </Button>
      ) : null}
    </div>,
    scroller,
  );
}
