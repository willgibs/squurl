// The focus is never lost. Whatever has it can go: a page makes way for another, the sidebar hides,
// a note is answered, a row is deleted, a toast runs out. The browser then leaves the focus on the
// page's body, where no key means anything and nothing shows where one is. Whoever takes a control
// away and knows the better place names it at once: a menu its button, a removed tag the next one.
// All the rest is this one rule's, for the whole window: the focus goes to what stood beside the
// control, else to what the window's keys act on. It comes with a part (small.ts), as nothing goes
// while the first screen is drawn.
import { swallowHeldReturn, topModal } from "@squurl/ui";
import { focusIsFree } from "./focus.ts";

/** A menu, a popover, a dialog or a toast on its way out (Base UI). */
const CLOSING = "[data-closed], [data-ending-style]";

/** What has the focus on a page that shows no cards: the start, a shelf or a board, or the way on. */
const PAGE_STOP =
  ".sq-shell-start, [data-collection][tabindex='0'], [data-board][tabindex='0'], .sq-shell-state button";

/** Out of the page, on its way out, or out of reach: it cannot have the focus. */
const isGone = (el: Element): boolean =>
  !el.isConnected ||
  el.matches(":disabled") ||
  el.closest(`[inert], ${CLOSING}`) !== null ||
  !el.checkVisibility({ visibilityProperty: true });

/** Where a control stands, noted while it has the focus: once it has gone the page cannot say. */
interface Place {
  el: HTMLElement;
  /** What it is in, the nearest first. */
  within: HTMLElement[];
  /** The other rows of the lists of links it is in: those after it, then those before it. */
  beside: HTMLElement[];
}

const nowhere = (): Place => ({ el: document.body, within: [], beside: [] });

function placeOf(el: HTMLElement): Place {
  const within: HTMLElement[] = [];
  for (let up = el.parentElement; up && up !== document.body; up = up.parentElement)
    within.push(up);
  const beside = within
    .filter((w) => w.localName === "nav")
    .flatMap((nav) => {
      const rows = [...nav.querySelectorAll<HTMLElement>("a, button")];
      const at = rows.indexOf(el);
      return [...rows.slice(at + 1), ...rows.slice(0, at).reverse()];
    });
  return { el, within, beside };
}

/** What it was in is closing, and gives the focus back itself as it leaves the page. */
const isLeaving = ({ within }: Place): boolean =>
  within.some((w) => w.isConnected && !w.hidden && w.matches(CLOSING));

/** A list closes up over a row that went, and a popover or a dialog that still stands keeps the keys. */
function nearest({ beside, within }: Place): HTMLElement | undefined {
  const row = beside.find((r) => !isGone(r));
  if (row) return row;
  const box = within.find((w) => w.matches("[role='dialog']") && !isGone(w));
  return box && homeIn(box);
}

/** A dialog's own place for the focus: its heading, where it has one that takes it. */
const homeIn = (box: HTMLElement): HTMLElement =>
  box.querySelector<HTMLElement>("[data-sq-focus-home], h1[tabindex]") ?? box;

export interface FocusKeeper {
  /**
   * Another page shows. A key that turned to it with the focus on nothing, as just after launch,
   * gives it to that page.
   */
  turned(): void;
  stop(): void;
}

/**
 * Watches the focus until it is stopped. `home` gives it to what the window's keys act on, or names
 * the page for its own place. While neither is there yet (a page's code on its way) nothing takes
 * the focus, and it is asked again as the page changes.
 */
export function keepFocus(home: () => HTMLElement | null): FocusKeeper {
  let has: Place | null = null;
  let lost: Place | null = null;
  let returnIsDown = false;
  let byKey = false;
  let frame = 0;
  const goHome = (): HTMLElement | null | undefined => {
    const over = topModal();
    if (over) return homeIn(over);
    const page = home();
    return page?.querySelector<HTMLElement>(PAGE_STOP) ?? page?.querySelector(".sq-grid");
  };
  const settle = () => {
    frame = 0;
    // In a window in the background it waits until the person is back.
    if (!lost || !document.hasFocus() || isLeaving(lost)) return;
    if (focusIsFree()) {
      // Scrolled to where it is out of sight, and ringed only for one who came by the keys.
      (nearest(lost) ?? goHome())?.focus({ focusVisible: byKey });
      if (focusIsFree()) return;
      // The Return that took the control away may still be held: it presses nothing here.
      if (returnIsDown) swallowHeldReturn();
    }
    lost = null;
  };
  // Two frames on: whoever knows a better place has named it by then.
  const soon = () => {
    frame ||= requestAnimationFrame(() => {
      frame = requestAnimationFrame(settle);
    });
  };
  const left = (place: Place) => {
    has = null;
    // Let go by hand (a press beside it, Escape in a field) it is not lost.
    if (!isGone(place.el)) return;
    lost = place;
    // Its own two frames: what is left of the wait for another is too short for who knows better.
    cancelAnimationFrame(frame);
    frame = 0;
    soon();
  };
  const onIn = (e: FocusEvent) => {
    lost = null;
    has = e.target instanceof HTMLElement ? placeOf(e.target) : null;
  };
  // Heard while the control is still in the page, and also as the whole window loses the focus.
  const onOut = () => {
    const was = has;
    queueMicrotask(() => {
      if (was && was === has && focusIsFree()) left(was);
    });
  };
  // WebKit says nothing when the control that has the focus is taken out of the page.
  const watch = new MutationObserver(() => {
    if (has && !has.el.isConnected) left(has);
    else if (lost) soon();
  });
  const onDown = () => {
    lost = null;
    byKey = false;
  };
  const onKey = (e: KeyboardEvent) => {
    byKey = true;
    if (e.key === "Enter") returnIsDown = e.type === "keydown";
  };
  const a = document.activeElement;
  if (a instanceof HTMLElement && !focusIsFree()) has = placeOf(a);
  watch.observe(document.body, { childList: true, subtree: true });
  const heard = new AbortController();
  const { signal } = heard;
  window.addEventListener("focusin", onIn, { signal });
  window.addEventListener("focusout", onOut, { signal });
  window.addEventListener("focus", soon, { signal });
  window.addEventListener("pointerdown", onDown, { signal, capture: true });
  window.addEventListener("keydown", onKey, { signal, capture: true });
  window.addEventListener("keyup", onKey, { signal, capture: true });
  return {
    turned() {
      if (!byKey || !focusIsFree()) return;
      lost ??= nowhere();
      soon();
    },
    stop() {
      cancelAnimationFrame(frame);
      watch.disconnect();
      heard.abort();
    },
  };
}
