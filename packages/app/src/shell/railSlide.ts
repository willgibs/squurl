// The sidebar goes and comes in one movement with everything beside it: it slides out over the
// window's edge while the cards, the toolbar and what heads the page glide to where they will stand.
// Without this it is there or not from one frame to the next (useRail.ts).
import { prefersReducedMotion, SPRING_RELAYOUT, springEasing } from "@squurl/tokens";
import { flushSync } from "react-dom";

/** The page that runs off the window's right edge, and what stands at that edge on it. */
const RUNS_OFF = ".sq-collections";
const AT_EDGE = ".sq-shelf-edge[data-dir='1']";

/**
 * What moves with the sidebar, each by its own left edge. The cards follow by their own layout. A
 * page moves as a whole, and what stands in its middle or at its right end comes from where it
 * stood as well: it is looked at once its page is on its way, and goes only what is left for it.
 */
const MOVES = [
  ".sq-toolbar > *",
  ".sq-shell-grid-area > :not(.sq-shell-grid, .sq-color-strip)",
  ".sq-shell-state > *",
  ".sq-shell-start-words > *",
  ".sq-shell-start-try",
  ".sq-shell-view-line > *",
  AT_EDGE,
  ".sq-shell-selection > *",
  ".sq-sort-top > *",
  ".sq-sort-bar > *",
].join();

/** The page's cards, which glide by their own layout once told that a new width is on its way. */
export interface Glides {
  glideNext(): void;
}

/** The animations that hold a page's right edge. */
const HELD = "rail-held";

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
  for (const a of shell.querySelector(RUNS_OFF)?.getAnimations({ subtree: true }) ?? [])
    if (a.id === HELD) a.cancel();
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
    // Read after what it stands in was set on its way: rounded, or a hair of that would be a move.
    const by = el.isConnected ? Math.round((from - left(el)) * 100) / 100 : 0;
    // Added to where it is, so one that is still on its way from the last turn goes on from there.
    if (by !== 0)
      el.animate([{ translate: `${by}px 0` }, { translate: "0 0" }], {
        ...timing,
        composite: "add",
      });
    if (by < 0 && el.matches(RUNS_OFF)) holdRight(el, by, timing);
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

/**
 * A page that comes from the left is narrower by then, and what runs off the window's edge on it
 * would end `by` px short of that. It keeps the width it had until it stands.
 */
function holdRight(page: Element, by: number, timing: KeyframeAnimationOptions): void {
  const held = { ...timing, id: HELD };
  page.animate({ right: [`${by}px`, `${by}px`] }, held);
  for (const el of page.querySelectorAll(AT_EDGE))
    el.animate([{ translate: "0 0" }, { translate: `${by}px 0` }], held);
}
