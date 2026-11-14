import {
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  useLayoutEffect,
  useRef,
} from "react";
import { Glass } from "../components/Glass.tsx";
import { cx } from "../components/util.tsx";

export interface ToolbarProps {
  /** Left: the mode switcher. */
  start: ReactNode;
  /** Centre: the search capsule. */
  center: ReactNode;
  /** Right: a `<ToolbarActions>` capsule. */
  end: ReactNode;
  className?: string;
  style?: CSSProperties | undefined;
  /** Names the toolbar as a region landmark, so it can be reached by landmark navigation. */
  label?: string;
}

/**
 * The floating toolbar (recipes §2): three separate glass capsules over the grid, never a bar.
 * Position it with the host's layout (the boards put it at `top: 12px`, `left: grid-left + 12`,
 * `right: 28px`). The grid scrolls underneath.
 */
export function Toolbar({
  start,
  center,
  end,
  className,
  style,
  label,
}: ToolbarProps): ReactElement {
  return (
    <div
      className={cx("sq-toolbar", className)}
      style={style}
      {...(label ? { role: "region", "aria-label": label } : {})}
    >
      <div>{start}</div>
      <div>{center}</div>
      <div>{end}</div>
    </div>
  );
}

// Includes tabindex="-1": the roving pattern parks every control but one there.
const focusable = "button:not(:disabled), a[href], [tabindex]";

function toolbarItems(bar: HTMLElement): HTMLElement[] {
  return [...bar.querySelectorAll<HTMLElement>(focusable)].filter(
    (el) => el.getAttribute("aria-disabled") !== "true" && el.closest("[role='toolbar']") === bar,
  );
}

/** Makes `current` (or the first control) the toolbar's one tab stop. */
function setTabStop(bar: HTMLElement, current: HTMLElement | undefined): void {
  const items = toolbarItems(bar);
  const stop = current && items.includes(current) ? current : items[0];
  for (const el of items) {
    el.tabIndex = el === stop ? 0 : -1;
    if (el === stop) el.dataset.sqStop = "";
    else delete el.dataset.sqStop;
  }
}

/**
 * Left and Right (and Home, End) move focus between the controls of a `role="toolbar"`, as
 * assistive technology announces. Keys from portalled popups (a menu opened here) are ignored.
 */
function onToolbarKeyDown(event: KeyboardEvent<HTMLElement>): void {
  const bar = event.currentTarget;
  const target = event.target as HTMLElement;
  if (!bar.contains(target) || target.matches("input, textarea, [contenteditable]")) return;
  const items = toolbarItems(bar);
  const at = items.indexOf(target);
  if (at < 0) return;
  const next =
    event.key === "ArrowRight"
      ? (at + 1) % items.length
      : event.key === "ArrowLeft"
        ? (at - 1 + items.length) % items.length
        : event.key === "Home"
          ? 0
          : event.key === "End"
            ? items.length - 1
            : -1;
  if (next < 0) return;
  event.preventDefault();
  const el = items[next];
  if (!el) return;
  setTabStop(bar, el);
  el.focus();
}

/**
 * The actions capsule: icon buttons, a divider, then the one ink button. It follows the standard
 * toolbar pattern: the whole capsule is one Tab stop, arrow keys move within it, and the control
 * focused last stays the tab stop.
 */
export function ToolbarActions({
  children,
  label = "Library actions",
  className,
}: {
  children: ReactNode;
  label?: string;
  /** Extra classes, e.g. for the selection bar, which uses the same pattern. */
  className?: string;
}): ReactElement {
  const ref = useRef<HTMLElement>(null);
  // After every render (controls may have come or gone) exactly one control is tabbable.
  useLayoutEffect(() => {
    const bar = ref.current;
    if (!bar) return;
    setTabStop(
      bar,
      toolbarItems(bar).find((el) => el.dataset.sqStop === ""),
    );
  });
  return (
    <Glass
      ref={ref}
      role="toolbar"
      aria-label={label}
      className={cx("sq-toolbar-actions", className)}
      onKeyDown={onToolbarKeyDown}
      onFocus={(event: FocusEvent<HTMLElement>) => {
        const target = event.target as HTMLElement;
        if (toolbarItems(event.currentTarget).includes(target)) {
          setTabStop(event.currentTarget, target);
        }
      }}
    >
      {children}
    </Glass>
  );
}

export function Divider(): ReactElement {
  return <span className="sq-divider-v" aria-hidden="true" />;
}
