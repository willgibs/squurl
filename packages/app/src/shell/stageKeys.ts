// The keys while the stage is open. The window hands them over before anything behind the stage
// sees them (useShellKeys.ts); one that is not taken here goes on to the window's own keys.
import type { RefObject } from "react";
import { isMeta, isTextField, take } from "./keys.ts";
import type { InspectorPlacing } from "./useInspectorPlace.ts";
import type { Stage, StageStep } from "./useStage.ts";

const STEPS: Record<string, StageStep> = {
  j: 1,
  k: -1,
  ArrowRight: 1,
  ArrowLeft: -1,
  ArrowDown: "down",
  ArrowUp: "up",
};

export function stageKey(
  e: KeyboardEvent,
  o: {
    stage: Stage;
    inspector: InspectorPlacing;
    /** Whether the focused control was reached by keyboard (useInputKind.ts). */
    focusByKey: RefObject<boolean>;
  },
): void {
  const { stage, inspector } = o;
  const t = e.target as HTMLElement;
  // Cmd+I brings the Inspector over the picture and sends it away, under 832 only, from anywhere
  // in the view (a field left in the Inspector saves as leaving does).
  if (
    isMeta(e) &&
    !e.shiftKey &&
    !e.altKey &&
    e.key.toLowerCase() === "i" &&
    inspector.place !== "beside"
  ) {
    take(e);
    inspector.toggle();
    return;
  }
  if (isTextField(t)) return;
  // A menu, list or dialog opened inside the stage keeps its keys: the arrows move in it, Return
  // chooses, and Escape closes it before the stage.
  if (t.closest?.("[role='menu'], [role='listbox'], [role='dialog']:not(.sq-morph)")) return;
  // An open menu has the keys even before focus has moved into it (it moves a frame late).
  if (document.querySelector("[role='menu']:not([hidden])")) return;
  // Space presses the button or link reached by keyboard, and closes the stage from anywhere else:
  // after a click too, which can leave the focus on a button.
  const control = e.key === " " ? t.closest?.<HTMLElement>("button, a[href]") : null;
  if (control && o.focusByKey.current) {
    // A browser presses a button itself, once the key is up, but never a link.
    if (control.tagName === "A") {
      e.preventDefault();
      if (!e.repeat) control.click();
    }
    return;
  }
  // Escape sends a brought-over Inspector away before the stage's own Escape rules.
  if (e.key === "Escape" && inspector.place === "over" && !isMeta(e) && !e.altKey && !e.shiftKey) {
    take(e);
    inspector.toggle();
    return;
  }
  // A slider (the video's time and volume) moves with ↑ and ↓, Home, End and the pages; ← and →
  // still step items there, and Shift-← and Shift-→ move the video 5 seconds.
  if (t.closest?.("[role='slider']") && /^(ArrowUp|ArrowDown|Page|Home$|End$)/.test(e.key)) return;
  // Delete and Select All would act on the grid's selection, which is out of sight here.
  if (e.key === "Backspace" || e.key === "Delete" || (isMeta(e) && e.key === "a")) {
    take(e);
    return;
  }
  // Zoom, moving a zoomed picture and Escape back to Fit come first.
  if (stage.controls.current?.key(e)) {
    take(e);
    return;
  }
  const dir = STEPS[e.key];
  if (e.key === "Escape" || e.key === " ") stage.close();
  else if (dir !== undefined && !e.metaKey && !e.ctrlKey) stage.step(dir);
  else return;
  take(e);
}
