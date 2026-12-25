// The sidebar goes and comes in one movement with everything beside it: it slides out over the
// window's edge while the cards, the toolbar and what heads the page glide to where they will stand.
// Without this it is there or not from one frame to the next (useRail.ts).
import { prefersReducedMotion, SPRING_RELAYOUT, springEasing } from "@squurl/tokens";
import { flushSync } from "react-dom";

/** What stands by the sidebar's edge and moves with it. The cards follow by their own layout. */
const MOVES = [
  ".sq-toolbar > *",
  ".sq-shell-grid-area > :not(.sq-shell-grid, .sq-color-strip)",
  ".sq-shell-selection > *",
].join();

/** The page's cards, which glide by their own layout once told that a new width is on its way. */
export interface Glides {
  glideNext(): void;
}

const railOf = (shell: HTMLElement) =>
  shell.querySelector<HTMLElement>(":scope > .sq-shell-rail:not(.sq-shell-rail-over)");

/**
 * Turns the sidebar by `turn` and moves all of it from where it stood. A sidebar that goes has left
 * the page by then, its rows with it, so a likeness of it slides out: nothing in that can be reached.
 */
export function slideRail(shell: HTMLElement, grid: Glides | undefined, turn: () => void): void {
  if (prefersReducedMotion()) {
    turn();
    return;
  }
  // Turned again before it was away.
  shell.querySelector(":scope > .sq-shell-rail-likeness")?.remove();
  const { duration, easing } = springEasing(SPRING_RELAYOUT);
  const timing = { duration, easing };
  const left = (el: Element) => el.getBoundingClientRect().left;
  const was = new Map([...shell.querySelectorAll(MOVES)].map((el) => [el, left(el)]));
  const leaves = railOf(shell);
  const likeness = leaves?.cloneNode(true) as HTMLElement | undefined;
  const scrolled = leaves?.querySelector(".sq-shell-rail-list")?.scrollTop ?? 0;
  grid?.glideNext();
  flushSync(turn);
  for (const [el, from] of was) {
    const by = el.isConnected ? from - left(el) : 0;
    if (by !== 0) el.animate([{ translate: `${by}px 0` }, { translate: "0 0" }], timing);
  }
  const away = { translate: "calc(-100% - 2 * var(--sq-window-inset)) 0" };
  const comes = railOf(shell);
  comes?.animate([away, { translate: "0 0" }], timing);
  if (comes || !likeness) return;
  likeness.inert = true;
  likeness.setAttribute("aria-hidden", "true");
  for (const el of likeness.querySelectorAll("[id]")) el.removeAttribute("id");
  // In a box of its own, so that nobody takes it for the sidebar.
  const box = document.createElement("div");
  box.className = "sq-shell-rail-likeness";
  box.append(likeness);
  shell.append(box);
  const list = likeness.querySelector(".sq-shell-rail-list");
  if (list) list.scrollTop = scrolled;
  likeness.animate([{ translate: "0 0" }, away], { ...timing, fill: "forwards" }).onfinish = () =>
    box.remove();
  shell
    .querySelector(".sq-shell-rail-show")
    ?.animate([{ opacity: 0 }, { opacity: 0, offset: 0.3 }, { opacity: 1 }], timing);
}
