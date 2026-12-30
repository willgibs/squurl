/**
 * A press is one press however long Return or Space is held: a page clicks the button again at each
 * repeat, a Mac does not. `Button` and `IconButton` do this by themselves; a plain `<button>` or
 * link takes it as its `onKeyDown`.
 */
export function onlyFirstPress(e: Pick<KeyboardEvent, "key" | "repeat" | "preventDefault">): void {
  if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
}

/** For an `onClick`: the second click of a double click is not another press. */
export const once = (act: () => void) => (e: { detail: number }) => {
  if (e.detail <= 1) act();
};

/**
 * Until the Return that was just pressed is let go, its repeats reach nothing: what it pressed has
 * closed and the focus has moved on, to something a repeat would press or open.
 */
export function swallowHeldReturn(): void {
  const stop = (e: KeyboardEvent) => {
    if (e.key !== "Enter" || !e.repeat) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const end = (e: Event) => {
    if (e instanceof KeyboardEvent && e.key !== "Enter") return;
    window.removeEventListener("keydown", stop, true);
    window.removeEventListener("keyup", end, true);
    window.removeEventListener("blur", end);
  };
  window.addEventListener("keydown", stop, true);
  window.addEventListener("keyup", end, true);
  window.addEventListener("blur", end);
}
