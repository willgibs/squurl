import type { CSSProperties, KeyboardEvent, ReactElement, ReactNode } from "react";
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
}

/**
 * The floating toolbar (recipes §2): three separate glass capsules over the grid, never a bar.
 * Position it with the host's layout (the boards put it at `top: 12px`, `left: grid-left + 12`,
 * `right: 28px`). The grid scrolls underneath.
 */
export function Toolbar({ start, center, end, className, style }: ToolbarProps): ReactElement {
  return (
    <div className={cx("sq-toolbar", className)} style={style}>
      <div>{start}</div>
      <div>{center}</div>
      <div>{end}</div>
    </div>
  );
}

const focusable = "button:not(:disabled), a[href], [tabindex]:not([tabindex='-1'])";

/**
 * Left and Right (and Home, End) move focus between the controls of a `role="toolbar"`, as
 * assistive technology announces. Keys from portalled popups (a menu opened here) are ignored.
 */
function onToolbarKeyDown(event: KeyboardEvent<HTMLElement>): void {
  const bar = event.currentTarget;
  const target = event.target as HTMLElement;
  if (!bar.contains(target) || target.matches("input, textarea, [contenteditable]")) return;
  const items = [...bar.querySelectorAll<HTMLElement>(focusable)].filter(
    (el) => el.getAttribute("aria-disabled") !== "true",
  );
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
  items[next]?.focus();
}

/** The actions capsule: icon buttons, a divider, then the one ink button. */
export function ToolbarActions({
  children,
  label = "Library actions",
}: {
  children: ReactNode;
  label?: string;
}): ReactElement {
  return (
    <Glass
      role="toolbar"
      aria-label={label}
      className="sq-toolbar-actions"
      onKeyDown={onToolbarKeyDown}
    >
      {children}
    </Glass>
  );
}

export function Divider(): ReactElement {
  return <span className="sq-divider-v" aria-hidden="true" />;
}
