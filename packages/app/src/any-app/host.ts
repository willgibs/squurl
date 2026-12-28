import type { ItemID } from "@squurl/api/types";
import type { HostServices } from "../host.ts";

/** What the panel over another app needs from the host: the Mac app's, over a bridge of its own. */
export interface AnyAppHost
  extends Pick<HostServices, "mediaUrl" | "copyText" | "copyPicture" | "dragOut" | "keepInSight"> {
  /** The stored preferences as they are now: the window writes there what was opened last. */
  preferences(): Promise<Readonly<Record<string, string>>>;
  /** The panel was asked for: calls `listener` each time; returns the unsubscribe. */
  onOpen(listener: () => void): () => void;
  /** The field is empty and has the caret: the keys pressed since the shortcut come now. */
  takesKeys(): void;
  /**
   * The glass is this tall from here on, its top where it was (the page is always as tall as the
   * tallest). Resolves once it is, so what needs the room is drawn after there is room.
   */
  setHeight(height: number): Promise<void>;
  /** What `onOpen` asked for is drawn: the panel can be seen. */
  drawn(): void;
  /** Puts the panel away, and with it every trace of it. */
  close(): void;
  /** Something was copied: the keyboard goes back to the app under the panel at once, and the
   * panel, which says so, goes a moment later. */
  copied(): void;
  /** Opens an item in Squurl's own window, which comes forward. */
  show(id: ItemID): void;
}
