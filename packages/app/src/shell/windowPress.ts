/** The toolbar's height and the room above and below it: the part of the window that moves it. */
const TOP_ROW = 64;

/**
 * Lets the window be moved by the bare top of something that draws its own ground, such as a board.
 * The Mac app's script asks before each press (`squurl-window-press`, BRIDGE.md), and `bare` says
 * whether a press there would land on nothing. Nobody asks in a browser.
 */
export function movesWindow(
  el: HTMLElement,
  bare: (at: { clientX: number; clientY: number; target: EventTarget | null }) => boolean,
): () => void {
  const asked = (e: Event) => {
    const { x, y } = (e as CustomEvent<{ x: number; y: number }>).detail;
    if (y < TOP_ROW && bare({ clientX: x, clientY: y, target: e.target })) e.preventDefault();
  };
  el.addEventListener("squurl-window-press", asked);
  return () => el.removeEventListener("squurl-window-press", asked);
}
