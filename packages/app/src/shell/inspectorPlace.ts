/**
 * The Inspector in the focused view is a label set on the bare ground beside the picture. It is
 * there while the view has room for both (832 and wider) and gives the picture its room when it is
 * not; Command-I and the button at the top right overrule that at any width. Decided from the
 * focused view's own width (the layer it fills), never from the window's.
 */

/** Stored when the person overruled the width: null while the width decides. */
export type InspectorChoice = "shown" | "hidden" | null;

/** The label's column (`--sq-inspector-width`), and its inset from the view's right edge. */
export const LABEL = 264;
export const LABEL_INSET = 24;
/**
 * The room it takes at the view's right: the column, its inset, and the 16 that, with the
 * picture's own 24 (zoom.ts MARGIN_SIDE), stand between the two.
 */
export const INSPECTOR = LABEL + LABEL_INSET + 16;
/** From this width of the view the label is there on its own. */
export const BESIDE_FROM = 832;

export function inspectorShown(viewWidth: number, choice: InspectorChoice): boolean {
  return choice ? choice === "shown" : viewWidth >= BESIDE_FROM;
}

/** The width the picture leaves for the label. */
export function pictureRoom(shown: boolean): number {
  return shown ? INSPECTOR : 0;
}

/**
 * The choice after a press of Command-I. Pressed back to what the width does by itself, nothing is
 * remembered: a label hidden and shown again in a wide window still steps aside in a narrow one.
 */
export function toggledChoice(viewWidth: number, choice: InspectorChoice): InspectorChoice {
  const next = !inspectorShown(viewWidth, choice);
  if (next === inspectorShown(viewWidth, null)) return null;
  return next ? "shown" : "hidden";
}
