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

/** Opens what a secondary click opens: Control Return is the Mac's own key for it. */
export const isMenuKey = (e: Pick<KeyboardEvent, "key" | "shiftKey" | "ctrlKey">): boolean =>
  e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey) || (e.key === "Enter" && e.ctrlKey);

type Arrow = Pick<KeyboardEvent, "key" | "code" | "target">;

/**
 * A screen reader turned a slider up or down: WebKit sends the page → or ←, from no key at all
 * (`code` is empty). A real ← or → may mean something else there, as in the focused view.
 */
export const isSliderStep = (e: Arrow): boolean =>
  e.code === "" &&
  (e.key === "ArrowRight" || e.key === "ArrowLeft") &&
  (e.target as Element | null)?.closest?.("[role='slider']") != null;

/** The key a slider goes by, a screen reader's step among them. */
export const sliderKey = (e: Arrow): string =>
  isSliderStep(e) ? (e.key === "ArrowRight" ? "ArrowUp" : "ArrowDown") : e.key;

/** A held Return repeats keydown, and every repeat would press the button again. */
export function onlyFirstReturn(e: Pick<KeyboardEvent, "key" | "repeat" | "preventDefault">): void {
  if (e.key === "Enter" && e.repeat) e.preventDefault();
}
