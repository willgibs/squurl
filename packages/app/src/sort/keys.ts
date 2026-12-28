// The keys while Sort is open. The window hands them over before anything behind Sort sees them
// (useShellKeys.ts). One that is not taken here goes on to the window's own keys.
import type { RefObject } from "react";
import { isMeta, isSliderStep, isTextField, take } from "../shell/keys.ts";
import { RAIL_KEYS, railOrder } from "../shell/Rail.tsx";
import type { InspectorPlacing } from "../shell/useInspectorPlace.ts";
import type { Stage } from "../shell/useStage.ts";
import type { SortSession, SortWindow } from "./session.ts";

/** The digit a key stands for by where it is, so a keyboard that needs Shift for digits works too. */
function digitOf(e: KeyboardEvent): number | null {
  const at = /^(?:Digit|Numpad)([1-9])$/.exec(e.code)?.[1] ?? /^[1-9]$/.exec(e.key)?.[0];
  return at ? Number(at) : null;
}

export function sortKey(
  e: KeyboardEvent,
  o: {
    session: SortSession;
    collections: SortWindow["collections"];
    stage: Stage;
    inspector: InspectorPlacing;
    /** Whether the focused control was reached by keyboard (useInputKind.ts). */
    focusByKey: RefObject<boolean>;
  },
): void {
  const { session, stage } = o;
  const t = e.target as HTMLElement;
  // From anywhere in Sort: a field left in the Inspector saves as leaving it does.
  if (isMeta(e) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "i") {
    take(e);
    if (!e.repeat) o.inspector.toggle();
    return;
  }
  if (isTextField(t)) return;
  if (isMeta(e) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z") {
    take(e);
    if (!e.repeat) session.undo();
    return;
  }
  // A menu, list or dialog keeps its keys (the video's, the palette).
  if (t.closest?.("[role='menu'], [role='listbox'], [role='dialog']")) return;
  if (document.querySelector("[role='menu']:not([hidden])")) return;
  // Return and Space press the button or link reached by keyboard. One the pointer pressed has the
  // focus too, and there Return is what the bar says.
  const control = t.closest?.("button, a[href]");
  if (control && o.focusByKey.current && (e.key === "Enter" || e.key === " ")) {
    if (e.repeat) take(e);
    return;
  }
  // The video's sliders move with ↑ and ↓, Home, End and the pages.
  if (t.closest?.("[role='slider']") && /^(ArrowUp|ArrowDown|Page|Home$|End$)/.test(e.key)) return;
  if (isSliderStep(e)) return;
  // Zoom, moving a zoomed picture, a long note's scroll, the video's keys and Escape back to Fit.
  if (stage.id !== null && stage.controls.current?.key(e)) {
    take(e);
    return;
  }
  // Select All would act on the grid, which is out of sight; Cmd+Delete is the menu's own way to
  // the Trash.
  if (isMeta(e) && e.key.toLowerCase() === "a") {
    take(e);
    return;
  }
  const erase = e.key === "Backspace" || e.key === "Delete";
  if (e.altKey || (isMeta(e) && !erase)) return;
  const act = actionOf(e, session, o.collections, erase);
  if (!act) return;
  take(e);
  // A held key acts once.
  if (!e.repeat) act();
}

function actionOf(
  e: KeyboardEvent,
  session: SortSession,
  collections: SortWindow["collections"],
  erase: boolean,
): (() => void) | null {
  if (erase) return () => session.trash();
  const digit = digitOf(e);
  if (digit !== null && digit <= RAIL_KEYS) {
    const c = railOrder(collections)[digit - 1];
    return () => c && session.add(c.id, e.shiftKey);
  }
  if (e.shiftKey) return null;
  switch (e.key) {
    case "Enter":
      return () => session.enter();
    case "ArrowRight":
    case "j":
    case "J":
      return () => session.pass();
    case "ArrowLeft":
    case "k":
    case "K":
      return () => session.back();
    case "c":
    case "C":
      return () => session.choose();
    case "o":
    case "O":
      return () => session.takeApart();
    case "Escape":
    case " ":
      return () => session.leave();
    default:
      return null;
  }
}
