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
