// What the host offers the interface besides the core. The Mac app fills it from the bridge's
// shell commands; a browser gets the safe fallbacks. The app never touches window.squurlBridge.
import type { Item, ItemID } from "@squurl/api/types";

/** What an image is for: a card in the grid, or the focused view. */
export type MediaUse = "card" | "focus";

export interface HostServices {
  /**
   * URL of an image for an item, for a use. The host owns media addresses and decides which
   * size or variant serves the use; the interface never assembles one. Undefined shows the
   * item's dominant colour only.
   */
  mediaUrl(item: Item, use: MediaUse): string | undefined;
  /** Opens Quick Look on items (Space in the grid). Absent: Space opens the focused view. */
  quickLook?(ids: readonly ItemID[], index: number): void;
  /** Closes Quick Look if it is open. */
  closeQuickLook?(): void;
  /**
   * The data is the bundled sample library, not the person's own: the shell says so with a
   * quiet marker, so nothing pretends to be real.
   */
  sample?: boolean;
  /** The window draws its own controls at the top left (the Mac app); keep that corner clear. */
  windowControls?: boolean;
}

/** A browser with nothing native: colour placeholders, no Quick Look. */
export const browserHost: HostServices = {
  mediaUrl: () => undefined,
};
