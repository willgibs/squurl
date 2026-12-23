/** Command, or Control where a keyboard has none. */
export const isMeta = (e: KeyboardEvent) => e.metaKey || e.ctrlKey;

const TEXT_FIELD =
  "input, textarea, [contenteditable='true'], [contenteditable=''], [contenteditable='plaintext-only']";

/** The event's target takes typing (a field), so keys and pastes belong to it. */
export function isTextField(target: EventTarget | null): boolean {
  return !!(target as HTMLElement | null)?.closest?.(TEXT_FIELD);
}

/** The key is done with: neither the browser nor anything further in the page acts on it. */
export function take(e: KeyboardEvent): void {
  e.preventDefault();
  e.stopPropagation();
}

/** A held Return repeats keydown, and every repeat would press the button again. */
export function onlyFirstReturn(e: Pick<KeyboardEvent, "key" | "repeat" | "preventDefault">): void {
  if (e.key === "Enter" && e.repeat) e.preventDefault();
}
