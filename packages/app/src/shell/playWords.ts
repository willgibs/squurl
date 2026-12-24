// What stands in the focused view for a file the page cannot show itself.
import { cleanUntrustedText } from "@squurl/ui";

/** The focused view's one line for a video the web view cannot play (lane FV1, decision 1). */
export const CANNOT_PLAY = "This video cannot be played here.";

/**
 * The words of the button under it, as the card's menu names its row (decision 2): the default
 * app's name once the host answers it, "Open in Default App" until then or when it has none, and
 * null when the host cannot open a file (in a browser), so there is no button.
 */
export function openFileWords(canOpen: boolean, app: string | null | undefined): string | null {
  if (!canOpen) return null;
  const name = app ? cleanUntrustedText(app, 120) : "";
  return name ? `Open in ${name}` : "Open in Default App";
}
