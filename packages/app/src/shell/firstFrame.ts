import { useEffect, useRef } from "react";
import type { FirstScreen } from "../host.ts";

/** The first real screen the shell shows, or null while it still waits for the library. */
export function firstScreen(state: {
  error: boolean;
  mode: "library" | "collections";
  loading: boolean;
  starting: boolean;
}): FirstScreen | null {
  if (state.error) return "error";
  if (state.mode === "collections") return "collections";
  if (state.loading) return null;
  return state.starting ? "welcome" : "library";
}

const nextFrame = (step: () => void) => void requestAnimationFrame(step);

/**
 * Tells the host once that the first real screen has been drawn: two frames after the first
 * commit that showed it. The first frame paints it; at the second the painted frame has been
 * handed to the window, so a window shown then appears with it. A page whose frames never come
 * (a window off screen) never tells, and the host shows its window at its own limit.
 */
export function useFirstFrame(
  screen: FirstScreen | null,
  tell: ((screen: FirstScreen) => void) | undefined,
  frame: (step: () => void) => void = nextFrame,
): void {
  const told = useRef(false);
  useEffect(() => {
    if (!screen || !tell || told.current) return;
    told.current = true;
    frame(() => frame(() => tell(screen)));
  }, [screen, tell, frame]);
}
