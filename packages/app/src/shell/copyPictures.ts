// Apart from the copying of text (clipboard.ts), which only parts do: this one comes with the first
// screen, whose keys and menu bar copy what is selected.
import type { ItemID } from "@squurl/api/types";
import { connectedHost } from "../host.ts";

/**
 * Puts saves' originals on the clipboard through the host (the Mac app's `shell.copyPicture`; one
 * picture goes with its image data). A refusal shows "Could not copy" Resolves whether it got
 * there; false at once where the host has no command for it, or for no ids.
 */
export async function copyPictures(ids: readonly ItemID[]): Promise<boolean> {
  const connected = connectedHost();
  const copy = connected?.host.copyPicture;
  if (!connected || !copy || ids.length === 0) return false;
  try {
    await copy(ids.slice(0, 500));
    return true;
  } catch {
    connected.failed("Could not copy");
    return false;
  }
}
