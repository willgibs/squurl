// Tab goes round an open dialog of the window's own (the stage, Rediscover's page): everything behind
// it is inert, so Tab past its last control reached the page's body.
import type { FocusEvent, KeyboardEvent, ReactElement, ReactNode, RefObject } from "react";

const CONTROLS = "button, [href], input, select, textarea, [tabindex]";
const EDGE_STYLE = {
  position: "fixed",
  inset: 0,
  width: 1,
  height: 1,
  clipPath: "inset(50%)",
} as const;

function wrapFocus(
  box: HTMLElement | null,
  e: FocusEvent<HTMLElement>,
  edge: "start" | "end",
): void {
  if (!box) return;
  const controls = controlsIn(box);
  const from = e.relatedTarget;
  // From a control inside, an edge is a wrap; from the layer itself or from outside, an entry.
  const within = from instanceof Node && from !== box && box.contains(from);
  const first = edge === "start" ? !within : within;
  (first ? controls[0] : controls.at(-1))?.focus();
}

function controlsIn(box: HTMLElement): HTMLElement[] {
  return [...box.querySelectorAll<HTMLElement>(CONTROLS)].filter(
    (c) =>
      c.tabIndex >= 0 &&
      !c.matches(":disabled, [data-focus-edge]") &&
      c.checkVisibility({ visibilityProperty: true }),
  );
}

/**
 * Shift-Tab from the layer itself (where focus lands on open): nothing before it but the inert
 * page, so the browser sent focus to the body. It goes to the last control instead.
 */
export function backFromLayer(e: KeyboardEvent<HTMLDivElement>): void {
  if (e.key !== "Tab" || !e.shiftKey || e.target !== e.currentTarget) return;
  const last = controlsIn(e.currentTarget).at(-1);
  if (!last) return;
  e.preventDefault();
  last.focus();
}

/**
 * An edge before and after what is in the dialog `box`, while it is `on`. Each hands focus on at
 * once: forward to the first control, backward to the last.
 */
export function TabRound(p: {
  box: RefObject<HTMLElement | null>;
  on: boolean;
  children: ReactNode;
}): ReactElement {
  return (
    <>
      {p.on ? <FocusEdge onFocus={(e) => wrapFocus(p.box.current, e, "start")} /> : null}
      {p.children}
      {p.on ? <FocusEdge onFocus={(e) => wrapFocus(p.box.current, e, "end")} /> : null}
    </>
  );
}

function FocusEdge({ onFocus }: { onFocus: (e: FocusEvent<HTMLElement>) => void }): ReactElement {
  // A focus guard, like the ones Base UI puts beside its dialogs: it takes Tab only to pass it on
  // in the same moment, so a screen reader is never meant to read it.
  return (
    // biome-ignore lint/a11y/noAriaHiddenOnFocusable: a focus guard, never focused for long.
    // biome-ignore lint/a11y/noNoninteractiveTabindex: it must be in the Tab order to catch Tab.
    <span data-focus-edge="" tabIndex={0} aria-hidden="true" style={EDGE_STYLE} onFocus={onFocus} />
  );
}
