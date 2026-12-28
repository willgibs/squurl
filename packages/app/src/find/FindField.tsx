// The search while a picture is over the window: what a drop there does, in its place and in its shape.
// It says so for as long as the drag lasts, and then that the picture is being looked at. Too small for
// the words, as in a narrow window, it grows to the left over what stands there.
import { Icon } from "@squurl/ui";
import { Search, X } from "lucide-react";
import { type ReactElement, useEffect, useLayoutEffect, useState } from "react";
import { onResize } from "../resize.ts";
import { FIND_WORDS, READING_WORDS } from "./words.ts";

/** The least room for the words. */
const LEAST = 248;

export type FindState = "offered" | "over" | "reading";

export function FindField({
  state,
  onStop,
}: {
  state: FindState;
  /** The picture is not looked for after all. */
  onStop(): void;
}): ReactElement | null {
  const [at, setAt] = useState<{ left: number; top: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const search = document.querySelector<HTMLElement>(".sq-shell-search");
    if (!search) return;
    return onResize([search, document.documentElement], () => {
      const { right, top, width } = search.getBoundingClientRect();
      const wide = Math.max(width, LEAST);
      setAt({ left: right - wide, top, width: wide });
    });
  }, []);
  const isReading = state === "reading";
  useEffect(() => {
    if (!isReading) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      onStop();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [isReading, onStop]);
  if (!at) return null;
  return (
    <div className="sq-find-field" data-state={state} style={at}>
      <Icon icon={Search} />
      <span className="sq-find-words" role="status">
        {isReading ? READING_WORDS : FIND_WORDS}
      </span>
      {isReading ? (
        <button
          type="button"
          className="sq-unbutton sq-search-clear sq-reach"
          aria-label="Stop Looking"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onStop}
        >
          <Icon icon={X} size={12} />
        </button>
      ) : null}
    </div>
  );
}

/** Whether a point is on the search that says so. */
export const isOnField = (x: number, y: number): boolean => {
  const r = document.querySelector(".sq-find-field")?.getBoundingClientRect();
  return !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
};
