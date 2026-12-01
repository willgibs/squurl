// Copying text: the one place the interface writes the clipboard (Copy link address; later
// Copy setup). A copy needs the person's gesture, so call it straight from a click or a key:
// the first write starts before the first await, inside that gesture.

import { connectedHost } from "../host.ts";

/**
 * Puts `text` on the clipboard as plain text: through the host where it has a command for it (the
 * Mac app; a refusal shows "Could not copy."), else the page's own clipboard. Resolves whether
 * it got there. `saysItself`: the caller says a refusal in place (the Connect panel), so no toast
 * says it a second time.
 */
export async function copyText(
  text: string,
  { saysItself = false }: { saysItself?: boolean } = {},
): Promise<boolean> {
  const connected = connectedHost();
  const copy = connected?.host.copyText;
  if (connected && copy) {
    try {
      await copy(text);
      return true;
    } catch {
      if (!saysItself) connected.failed("Could not copy.");
      return false;
    }
  }
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Refused (no permission, or the page lost focus): try the older command below.
    }
  }
  return copyByCommand(text);
}

/**
 * The older copy command, from a hidden field that is removed again at once. Focus, the text
 * selection and the scroll position are put back as they were. When this fails too, nothing is
 * left behind, the clipboard is unchanged and the result is false.
 */
function copyByCommand(text: string): boolean {
  if (typeof document === "undefined" || !document.body) return false;
  const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const selection = document.getSelection();
  const ranges = selection
    ? Array.from({ length: selection.rangeCount }, (_, i) => selection.getRangeAt(i))
    : [];
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.setAttribute("aria-hidden", "true");
  field.tabIndex = -1;
  Object.assign(field.style, {
    position: "fixed",
    top: "0",
    left: "0",
    width: "1px",
    height: "1px",
    padding: "0",
    border: "0",
    opacity: "0",
    pointerEvents: "none",
  });
  document.body.append(field);
  try {
    field.focus({ preventScroll: true });
    field.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    field.remove();
    if (selection) {
      selection.removeAllRanges();
      for (const range of ranges) selection.addRange(range);
    }
    focused?.focus({ preventScroll: true });
  }
}
