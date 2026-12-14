/**
 * Round 15, option B: where the Inspector is in the focused view, decided from the focused view's
 * own width (the layer the view fills), never from the window's. While the stage left of the
 * Inspector would be at least 440 wide (a view of 832 and wider) the Inspector sits beside the
 * picture, as built. Narrower, it is aside and the picture takes the view; a button brings it
 * over the right of the picture, which does not move.
 */
export type InspectorPlace = "beside" | "aside" | "over";

/** The Inspector's room at the view's right: --sq-inspector-width plus its 12 px insets. */
export const INSPECTOR = 368 + 24;
/** How far in from the view's right the Inspector's left edge is: its width and its right inset. */
export const INSPECTOR_EDGE = 368 + 12;
/** The least stage beside the Inspector (round 15: a number in the interface, no token). */
export const STAGE_LEAST = 440;

/** Beside from a view of 832; under it the Inspector is aside unless it has been brought over. */
export function inspectorPlace(viewWidth: number, broughtOver: boolean): InspectorPlace {
  if (viewWidth - INSPECTOR >= STAGE_LEAST) return "beside";
  return broughtOver ? "over" : "aside";
}

/** The width the picture leaves for the Inspector: none unless it is beside. */
export function pictureRoom(place: InspectorPlace): number {
  return place === "beside" ? INSPECTOR : 0;
}

/** Where the room of what stays with the picture (the video's controls, the panel of a video that
 * cannot be played) ends: at the stage's right, or at the Inspector's left edge while it is over. */
export function roomRight(stageWidth: number, place: InspectorPlace): number {
  return place === "over" ? Math.max(1, stageWidth - INSPECTOR_EDGE) : stageWidth;
}
