// What is typed after Cmd+K and before the palette's field is there: its code comes just after the
// window's first screen, and an open menu closes first. A person types on without looking, and the
// page behind would take a space or a letter for one of its own keys.

export interface Early {
  text: string;
  /** Return was pressed after it: nothing typed later belongs to it. */
  chosen: boolean;
}

export const NOTHING_YET: Early = { text: "", chosen: false };

/** What is typed so far once `key` is pressed too; null when it takes the opening back. */
export function typedEarly(early: Early, key: string): Early | null {
  if (key === "Escape") return null;
  if (early.chosen) return early;
  if (key === "Enter") return { ...early, chosen: true };
  const letters = [...early.text];
  if (key === "Backspace") return { ...early, text: letters.slice(0, -1).join("") };
  // The others have names ("ArrowDown", "Tab"). They are about a list that is not there yet.
  return [...key].length === 1 ? { ...early, text: early.text + key } : early;
}

/** Types it into the field that has the focus, as the person would have. */
export function typeIn(field: Element | null, { text, chosen }: Early): void {
  if (!(field instanceof HTMLInputElement)) return;
  // Goes where the caret is and tells React of it, as no other way does both.
  if (text) document.execCommand("insertText", false, text);
  // Once the palette has the text: it then waits for the answer to that, and chooses from it.
  if (chosen)
    queueMicrotask(() =>
      field.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      ),
    );
}
