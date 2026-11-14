// A polite live region for changes a sighted person sees but no toast names (an undo, the
// focused view opening). It is clipped to nothing, so it never shows or moves anything.
import { type ReactElement, useCallback, useMemo, useRef } from "react";

export function useAnnouncer(): [ReactElement, (message: string) => void] {
  const ref = useRef<HTMLDivElement>(null);
  const announce = useCallback((message: string) => {
    const el = ref.current;
    if (!el) return;
    // Cleared first, so the same words twice in a row are read twice.
    el.textContent = "";
    requestAnimationFrame(() => {
      el.textContent = message;
    });
  }, []);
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
