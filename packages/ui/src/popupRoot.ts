// What the content of a menu or a popover needs of its Root. It comes with that content, after the first
// screen (popupPart.tsx); what their triggers need is in modal.ts.
import { createContext, useContext, useLayoutEffect, useState } from "react";
import {
  type FinalFocus,
  type FocusTarget,
  isElsewhere,
  PopupMovedOn,
  type PopupRoot,
} from "./modal.ts";

/**
 * The `finalFocus` for Base UI's popup. A popup gives focus back when it has left the page, some
 * 100 ms after it closed. By then the person can have opened the next menu, which closes when it
 * loses focus, or be typing in a field. Base UI looks where focus has gone only when no target is
 * named, and does not see a menu that has just opened and has no focus yet, so this does.
 */
export function useFinalFocus<How>(
  target: FinalFocus<How> = true,
): boolean | ((how: How) => FocusTarget) {
  const movedOn = useContext(PopupMovedOn);
  if (target === false) return false;
  return (how) => {
    // With no target named, anything that has the focus by then keeps it.
    const moved = movedOn() || (target === true && isElsewhere(document.activeElement));
    if (target === true) return !moved;
    const to = typeof target === "function" ? target(how, moved) : target.current;
    return moved ? false : to;
  };
}

/**
 * For whoever draws Base UI's Root, whether that is open. It is closed in its first commit, before
 * anything is painted, so a menu that was asked for before its code came opens like any other. A
 * press of the keyboard is given to the trigger again once that hears Base UI: a menu opens on its
 * first row then, and at once.
 */
export function useRootOpen(root: Pick<PopupRoot, "open" | "setRooted" | "pressed">): boolean {
  const { open, setRooted, pressed } = root;
  const [step, setStep] = useState<"new" | "pressing" | "here">("new");
  useLayoutEffect(() => {
    setRooted(true);
    return () => setRooted(false);
  }, [setRooted]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: what is open as the Root comes in
  useLayoutEffect(() => {
    if (step === "here") return;
    const was = open ? pressed.current : null;
    if (step === "new" && was?.key) {
      setStep("pressing");
      return;
    }
    pressed.current = null;
    if (step === "pressing") was?.trigger.click();
    setStep("here");
  }, [step]);
  return step === "here" && open;
}

/**
 * The layer a menu or popover opens on: over the library, or, inside a modal panel or dialog
 * (which provide `"modal"`), over that panel and still under the consent panel.
 */
export const PopupLayer = createContext<"library" | "modal">("library");

/** The class that puts a menu's or a popover's positioner on its layer. */
export function usePopupLayerClass(): string {
  return useContext(PopupLayer) === "modal" ? "sq-layer-modal-popup" : "sq-layer-popup";
}
