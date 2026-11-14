// A polite live region for changes a sighted person sees but no toast names (an undo, the
// focused view stepping to another item). It is clipped to nothing, so it never shows or moves
// anything, and it never takes focus.
import { type ReactElement, useCallback, useEffect, useMemo, useRef } from "react";

/**
 * Quiet time before a message is read. Holding J or K steps through items many times a second;
 * only the item it settles on is read, so a screen reader is never flooded.
 */
export const ANNOUNCE_SETTLE_MS = 250;

export function useAnnouncer(): [ReactElement, (message: string) => void] {
  const ref = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const frame = useRef(0);
  const announce = useCallback((message: string) => {
    clearTimeout(timer.current);
    cancelAnimationFrame(frame.current);
    timer.current = setTimeout(() => {
      const el = ref.current;
      if (!el) return;
      // Cleared first, so the same words twice in a row are read twice.
      el.textContent = "";
      frame.current = requestAnimationFrame(() => {
        el.textContent = message;
      });
    }, ANNOUNCE_SETTLE_MS);
  }, []);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      cancelAnimationFrame(frame.current);
    },
    [],
  );
  const region = useMemo(
    () => (
      <div
        ref={ref}
        className="sq-grid-live"
        aria-live="polite"
        aria-atomic="true"
        data-announcer=""
      />
    ),
    [],
  );
  return [region, announce];
}
