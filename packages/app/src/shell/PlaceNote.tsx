import type { TransientPlace } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { Button } from "@squurl/ui";
import {
  type ReactElement,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { PLACE_TEXT, PLACE_TITLE } from "./messages.ts";

/**
 * A card at the rail's foot that may go while one of its buttons has focus: focus then moves to
 * the next control of the foot (Hidden), never to the page body. Its buttons set `focused` on
 * focus and clear it when focus moves elsewhere on its own.
 */
export function useFootFocus(): {
  card: RefObject<HTMLDivElement | null>;
  focused: RefObject<boolean>;
} {
  const card = useRef<HTMLDivElement>(null);
  const focused = useRef(false);
  useLayoutEffect(() => {
    const el = card.current;
    const foot = el?.parentElement;
    return () => {
      const lost = !document.activeElement || document.activeElement === document.body;
      if (!el || !foot || !(el.contains(document.activeElement) || (focused.current && lost)))
        return;
      const next = Array.from(foot.querySelectorAll<HTMLElement>("a, button")).find(
        (c) => !el.contains(c),
      );
      queueMicrotask(() => next?.focus());
    };
  }, []);
  return { card, focused };
}

/**
 * The card at the foot of the rail while the app runs from a temporary place (board R11-4, w4):
 * quiet, never dismissed, the same words for every kind of place. "Show in Finder" shows the app
 * so the person can drag it to Applications; it is absent where the host cannot show it.
 */
export function PlaceNote({ onShow }: { onShow?: (() => void) | undefined }): ReactElement {
  const id = useId();
  const { card, focused } = useFootFocus();
  return (
    <div ref={card} className="sq-shell-place">
      <p id={`${id}-title`} className="sq-shell-place-title">
        {PLACE_TITLE}
      </p>
      <p id={`${id}-text`} className="sq-shell-place-text">
        {PLACE_TEXT}
      </p>
      {onShow ? (
        <Button
          size="sm"
          aria-describedby={`${id}-title ${id}-text`}
          onFocus={() => {
            focused.current = true;
          }}
          onBlur={(e) => {
            if (e.relatedTarget) focused.current = false;
          }}
          onClick={(e) => {
            // A double click shows the app once: its second click is not another.
            if (e.detail <= 1) onShow();
          }}
          onKeyDown={(e) => {
            // A held Return shows it once: the keys it repeats are not more clicks.
            if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
          }}
        >
          Show in Finder
        </Button>
      ) : null}
    </div>
  );
}

/**
 * Where the app runs from, as `app.info` says: undefined until it answers, null when the place
 * lasts (or the app could not say). Read again when the window becomes active.
 */
export function useAppPlace(client: CoreClient): TransientPlace | null | undefined {
  const [place, setPlace] = useState<TransientPlace | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    // One question at a time: a window that comes back says so twice (focus, visibility).
    let asking = false;
    const read = () => {
      if (asking) return;
      asking = true;
      client
        .call("app.info")
        .then(
          (info) => live && setPlace(info.transientPlace ?? null),
          () => live && setPlace((p) => p ?? null),
        )
        .finally(() => {
          asking = false;
        });
    };
    read();
    const again = () => {
      if (document.visibilityState === "visible") read();
    };
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      live = false;
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [client]);
  return place;
}
