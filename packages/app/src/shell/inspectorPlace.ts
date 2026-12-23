/**
 * The Inspector in the focused view is a label set on the bare ground beside the picture. It is
 * there while the view has room for both (832 and wider), and a narrower one gives the picture its
 * whole width. Command-I and the button at the top right turn it at any width: hidden in a wide view
 * is a choice that is kept, shown in a narrow one lasts until the view closes, so the next picture
 * has the width again. Decided from the focused view's own width (the layer it fills), never from
 * the window's.
 */

/** Stored when the person hid it where there is room: null while the width decides. */
export type InspectorChoice = "hidden" | null;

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
  return choice === null && viewWidth >= BESIDE_FROM;
}

/** The width the picture leaves for the label. */
export function pictureRoom(shown: boolean): number {
  return shown ? INSPECTOR : 0;
}

/** What a press of Command-I leaves: the choice that is kept, and whether it shows for this view. */
export interface Turned {
  choice: InspectorChoice;
  once: boolean;
}

/** `once`: shown until the view closes, whatever the width and the choice say. */
export function turned(viewWidth: number, choice: InspectorChoice, once: boolean): Turned {
  const byItself = inspectorShown(viewWidth, choice);
  if (once && !byItself) return { choice, once: false };
  if (viewWidth < BESIDE_FROM) return { choice, once: true };
  return { choice: byItself ? "hidden" : null, once: false };
}
