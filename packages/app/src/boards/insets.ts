import type { Insets } from "@squurl/canvas";

/** Room for what floats over an open board: the controls above, the bar below. */
export const BOARD_INSETS: Insets = { top: 76, right: 28, bottom: 92, left: 28 };
/** In a window narrower than this the library's panel is narrower, on a ground of its own. */
export const PANEL_BESIDE_FROM = 960;
export const panelWidth = (window: number): number => (window >= PANEL_BESIDE_FROM ? 368 : 320);
/** The panel's distance to the window's edges, and to what stands beside it. */
export const PANEL_GAP = 12;
/** The same room with the panel open: a board is fitted into what it leaves free. */
export const besidePanel = (width: number): Insets => ({
  ...BOARD_INSETS,
  right: BOARD_INSETS.right + width + PANEL_GAP,
});
/** The room around a board on its cover, by which an opening one also finds it there. */
export const COVER_INSETS: Insets = { top: 20, right: 20, bottom: 20, left: 20 };
