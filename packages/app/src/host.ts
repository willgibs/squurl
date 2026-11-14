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
  /**
   * Native intake (the Mac app): the host names dropped, pasted and chosen files by path and the
   * interface adds them as `items.add` file inputs, so no file is read into the page. Each
   * resolves with no paths when there was nothing native (an image dragged from a web page has
   * no file); the interface then reads the files the event carries, as in a browser.
   */
  intake?: HostIntake;
  /**
   * The interface hands the host its Settings controls once mounted (and again if it remounts),
   * so a native menu item can open them; the returned function is called on unmount. Cmd+, in
   * the page does the same. Every control does nothing while a consent prompt is open.
   */
  connectSettings?(controls: SettingsControls): () => void;
}

/** Settings, for the host's menu (Squurl › Settings…, Cmd+,). */
export interface SettingsControls {
  open(): void;
  close(): void;
  /** Opens Settings, or closes it when open: what Cmd+, does in the page. */
  toggle(): void;
  isOpen(): boolean;
}

export interface HostFiles {
  readonly paths: readonly string[];
  /** Called once the files are added (or failed), so the host can remove temporary copies. */
  done?(): void;
}

export interface HostIntake {
  /** The files of the drop that just reached the page. */
  drop(): Promise<HostFiles>;
  /** The files, or image data saved to a temporary file, on the clipboard. */
  paste(): Promise<HostFiles>;
  /** Asks for files with the system's open panel (the Add button). */
  choose(): Promise<HostFiles>;
}

/** A browser with nothing native: colour placeholders, no Quick Look. */
export const browserHost: HostServices = {
  mediaUrl: () => undefined,
};
