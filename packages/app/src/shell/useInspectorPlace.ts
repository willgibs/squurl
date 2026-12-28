import {
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { PREFERENCES, usePreference } from "../preferences.ts";
import { onResize } from "../resize.ts";
import { BESIDE_FROM, inspectorShown, pictureRoom, turned } from "./inspectorPlace.ts";

const BUTTON = ".sq-focus-corner [aria-controls]";

/** The focused view's own width: the layer it fills, never the window. */
function viewWidth(root: HTMLElement | null): number {
  return root?.querySelector<HTMLElement>(".sq-morph")?.clientWidth ?? root?.clientWidth ?? 0;
}

export interface InspectorPlacing {
  shown: boolean;
  /** The Inspector's id, for the button's aria-controls. */
  id: string;
  /** Hides or shows it (inspectorPlace.ts says which of the two is kept). */
  toggle(): void;
  /** Shows it until the view closes, whatever was chosen (Rename… needs its title field). */
  showOnce(): void;
  /** The room it takes from the picture as of now, for where an opening picture lands. */
  room(): number;
}

/** Whether the Inspector is there in the focused view (inspectorPlace.ts), and its keys' verbs. */
export function useInspectorPlace(
  root: RefObject<HTMLElement | null>,
  /** The stage stands in the page, whose width decides: it comes just after the first screen. */
  here: boolean,
  open: boolean,
): InspectorPlacing {
  const id = useId();
  const [choice, setChoice] = usePreference(PREFERENCES.inspector);
  const [once, setOnce] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const shown = once || inspectorShown(narrow ? 0 : BESIDE_FROM, choice);
  const now = useRef({ choice, once, shown });
  now.current = { choice, once, shown };

  useLayoutEffect(() => {
    const layer = here ? root.current?.querySelector<HTMLElement>(".sq-morph") : null;
    if (!layer) return;
    return onResize([layer], () => setNarrow(!inspectorShown(layer.clientWidth, null)));
  }, [root, here]);

  useEffect(() => {
    if (!open) setOnce(false);
  }, [open]);

  // Hidden with focus inside (by a key, or as the window narrows): focus goes to the button, and a
  // field left behind saves as leaving it does.
  useLayoutEffect(() => {
    if (shown || !document.getElementById(id)?.contains(document.activeElement)) return;
    root.current?.querySelector<HTMLElement>(BUTTON)?.focus({ preventScroll: true });
  }, [shown, id, root]);

  const toggle = useCallback(() => {
    const at = now.current;
    const next = turned(viewWidth(root.current), at.choice, at.once);
    setOnce(next.once);
    if (next.choice !== at.choice) setChoice(next.choice);
  }, [root, setChoice]);
  const showOnce = useCallback(() => {
    now.current.once = true;
    setOnce(true);
  }, []);
  const room = useCallback(() => {
    const at = now.current;
    return pictureRoom(at.once || inspectorShown(viewWidth(root.current), at.choice));
  }, [root]);

  return useMemo(
    () => ({ shown, id, toggle, showOnce, room }),
    [shown, id, toggle, showOnce, room],
  );
}
