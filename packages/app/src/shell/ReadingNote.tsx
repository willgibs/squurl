import type { LibraryStore, ReadingProgress } from "@squurl/data";
import { type ReactElement, useEffect, useRef } from "react";
import { READ_ALL, readingDone, readingTitle } from "./messages.ts";

/**
 * The note at the foot of the rail while many pictures wait to be read (board R12-2, w9). It is
 * not a control: no role, no focus, nothing happens on a click.
 */
export function ReadingNote({
  reading,
  folded = false,
}: {
  reading: ReadingProgress;
  /** The one-line form: the second line stays in the page for a screen reader, with no height. */
  folded?: boolean;
}): ReactElement {
  return (
    <div className="sq-shell-reading" data-folded={folded ? "" : undefined}>
      <p className="sq-shell-reading-title">{readingTitle(reading.total)}</p>
      <p className="sq-shell-reading-done">{readingDone(reading.done)}</p>
      <div className="sq-shell-reading-bar" aria-hidden="true">
        <span style={{ width: `${(reading.share * 100).toFixed(2)}%` }} />
      </div>
    </div>
  );
}

/** By now what the core looks into as it starts is known, a daily copy that failed above all. */
const SETTLED_MS = 20_000;

/**
 * Keeps the library's state current when the window becomes active, and once by itself soon after
 * it opened: someone who opens it for a minute never comes back to it. Tells a screen reader once
 * when the note appears and once when it goes.
 */
export function useReadingNote(
  store: LibraryStore | null,
  reading: ReadingProgress | null,
  announce: (message: string) => void,
): void {
  useEffect(() => {
    if (!store) return;
    const again = () => {
      if (document.visibilityState === "visible") store.refreshInfo();
    };
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    const settled = setTimeout(again, SETTLED_MS);
    return () => {
      clearTimeout(settled);
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [store]);
  const shown = useRef(false);
  useEffect(() => {
    if (reading && !shown.current) {
      shown.current = true;
      announce(`${readingTitle(reading.total)}. ${readingDone(reading.done)}`);
    } else if (!reading && shown.current) {
      shown.current = false;
      announce(READ_ALL);
    }
  }, [reading, announce]);
}
