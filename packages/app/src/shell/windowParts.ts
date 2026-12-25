// From one part of the window to the next, however many controls each has: F6 and Shift F6, and for
// a keyboard whose F6 is behind another key, Control Tab and Control Shift Tab, the Mac's own way
// out of a view that keeps Tab for itself, as a board does. A message that waits comes first.
import { topModal } from "@squurl/ui";
import { take } from "./keys.ts";

/** Only those in the page, in sight and in reach are gone to, in the page's own order. */
const PARTS = [
  ".sq-shell-grid-area",
  ".sq-shell-selection",
  ".sq-move-line",
  ".sq-shell-rail-hidden",
  ".sq-rail",
  ".sq-shell-toolbar-wrap",
  ".sq-board-controls",
  ".sq-board-bar",
  ".sq-board-host",
  ".sq-board-library",
  ".sq-sort",
  ".sq-rediscover",
  ".sq-morph",
  ".sq-focus-bar",
  ".sq-shell-inspector",
  ".sq-settings-main",
].join(", ");

/** What a part is there for, where that is not its first control. */
const FIRST =
  ".sq-grid [tabindex='0'], [data-collection][tabindex='0'], [data-board][tabindex='0'], .sq-rail-row[tabindex='0'], .sq-rail-door[tabindex='0']";
const STOPS = "a[href], button, input, textarea, select, [tabindex]";
const MESSAGES = ".sq-toast-viewport";
const MESSAGE = ".sq-toast:not([data-ending-style], [data-limited], [inert])";

const inReach = (el: HTMLElement): boolean =>
  el.tabIndex >= 0 &&
  !el.matches(":disabled, [data-base-ui-focus-guard]") &&
  el.closest("[inert]") === null &&
  el.checkVisibility({ visibilityProperty: true });

/** The part a control is in: the innermost, as a board's bar stands among its controls. */
const partOf = (el: Element | null | undefined): HTMLElement | null => el?.closest(PARTS) ?? null;

/** Where the focus goes in a part, or undefined where it has nothing to go to. */
function stopIn(part: HTMLElement): HTMLElement | undefined {
  const own = (selector: string) =>
    [...part.querySelectorAll<HTMLElement>(selector)].find((x) => partOf(x) === part && inReach(x));
  return own(FIRST) ?? own(STOPS);
}

/** The part that was left for a message: from the message it goes on from there. */
let left: HTMLElement | null = null;

/** Goes to the next part, or the one before. True when the key was this one's. */
export function partKey(e: KeyboardEvent): boolean {
  const tab = e.key === "Tab" && e.ctrlKey;
  if (!(tab || (e.key === "F6" && !e.ctrlKey)) || e.metaKey || e.altKey) return false;
  const here = document.activeElement;
  // An open menu is left by Escape, which closes it.
  if (here?.closest("[role='menu']")) return false;
  const inMessage = here?.closest(MESSAGES) != null;
  if (!inMessage && document.querySelector(MESSAGE)) {
    left = partOf(here);
    // The messages take F6 themselves, and give the focus back to where it came from.
    if (!tab) return false;
    take(e);
    (here ?? document.body).dispatchEvent(
      new KeyboardEvent("keydown", { key: "F6", bubbles: true }),
    );
    return true;
  }
  const over = topModal();
  const parts = [...(over ?? document).querySelectorAll<HTMLElement>(PARTS)];
  if (over?.matches(PARTS)) parts.unshift(over);
  const from = inMessage ? left : partOf(here);
  // The one it is in stays among them: it is where the round is counted from.
  const round = parts.filter((p) => p === from || stopIn(p) !== undefined);
  const at = from ? round.indexOf(from) : -1;
  const by = e.shiftKey ? -1 : 1;
  const next =
    round[(at < 0 ? (by > 0 ? 0 : round.length - 1) : at + by + round.length) % round.length];
  const stop = next && next !== partOf(here) ? stopIn(next) : undefined;
  if (!stop) return false;
  take(e);
  stop.focus();
  return true;
}
