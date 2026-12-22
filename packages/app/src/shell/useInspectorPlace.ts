import { type RefObject, useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import { type InspectorPlace, inspectorPlace, pictureRoom } from "./inspectorPlace.ts";

const BUTTON = ".sq-focus-inspector-button";

/** The focused view's own width: the layer it fills, never the window. */
function focusViewWidth(root: HTMLElement | null): number {
  return root?.querySelector<HTMLElement>(".sq-morph")?.clientWidth ?? root?.clientWidth ?? 0;
}

export interface InspectorPlacing {
  place: InspectorPlace;
  /** The Inspector's id, for the button's aria-controls. */
  id: string;
  /** Brings the Inspector over the picture or sends it aside; nothing while it is beside. */
  toggle(): void;
  /**
   * The room it will take from the picture as the view opens, for where an opening picture lands:
   * asked before the view has opened, so measured there and then.
   */
  room(): number;
}

/**
 * Where the Inspector is in the focused view. Under 832 it starts aside;
 * crossing 832 either way, and opening the view again, start over: nothing is remembered. A step
 * to another save keeps it where it is.
 */
export function useInspectorPlace(
  root: RefObject<HTMLElement | null>,
  open: boolean,
): InspectorPlacing {
  const id = useId();
  const [narrow, setNarrow] = useState(false);
  const [over, setOver] = useState(false);
  const place: InspectorPlace = narrow ? (over ? "over" : "aside") : "beside";

  useLayoutEffect(() => {
    const layer = root.current?.querySelector<HTMLElement>(".sq-morph");
    if (!layer) return;
    const measure = () => setNarrow(inspectorPlace(layer.clientWidth, false) !== "beside");
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(measure);
    watch.observe(layer);
    return () => watch.disconnect();
  }, [root]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: crossing 832 is what starts over.
  useLayoutEffect(() => setOver(false), [narrow]);
  useLayoutEffect(() => {
    if (!open) setOver(false);
  }, [open]);

  const button = useCallback(
    () => root.current?.querySelector<HTMLElement>(BUTTON) ?? null,
    [root],
  );
  const panelNext = useRef(false);
  useLayoutEffect(() => {
    const panel = document.getElementById(id);
    if (place === "over" && panelNext.current) panel?.focus({ preventScroll: true });
    panelNext.current = false;
    // Sent aside (by the button, a key or the window narrowing) with focus inside: it goes to the
    // button, and a field left behind saves as leaving does.
    if (place === "aside" && panel?.contains(document.activeElement)) {
      button()?.focus({ preventScroll: true });
    }
  }, [place, id, button]);

  const toggle = useCallback(() => {
    if (place === "beside") return;
    if (place === "aside") {
      panelNext.current = true;
      setOver(true);
      return;
    }
    // Focus goes back to the button first, so the field it leaves saves before the panel hides.
    button()?.focus({ preventScroll: true });
    setOver(false);
  }, [place, button]);
  const room = useCallback(
    () => pictureRoom(inspectorPlace(focusViewWidth(root.current), false)),
    [root],
  );

  return { place, id, toggle, room };
}
