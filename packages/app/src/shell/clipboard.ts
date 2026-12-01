// Copying text: the one place the interface writes the clipboard (Copy link address; later
// Copy setup). A copy needs the person's gesture, so call it straight from a click or a key:
// both paths below start their write before the first await, inside that gesture.

/** Puts `text` on the clipboard as plain text. Resolves whether it got there. */
export async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }
  // No clipboard API (an insecure context): the older copy command, from a hidden field.
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.style.position = "fixed";
  field.style.opacity = "0";
  document.body.append(field);
  field.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    field.remove();
  }
}
