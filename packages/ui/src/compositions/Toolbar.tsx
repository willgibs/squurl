import { type CSSProperties, type ReactElement, type ReactNode, useRef } from "react";
import { Glass } from "../components/Glass.tsx";
import { cx } from "../components/util.tsx";
import { along, useOneStop } from "../oneStop.ts";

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

// Includes tabindex="-1": every control but one is parked there.
const CONTROLS = "button, a[href], [tabindex]";
const LEFT_AND_RIGHT = along("ArrowLeft", "ArrowRight", true);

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
  useOneStop(ref, CONTROLS, LEFT_AND_RIGHT);
  return (
    <Glass
      ref={ref}
      role="toolbar"
      aria-label={label}
      className={cx("sq-toolbar-actions", className)}
    >
      {children}
    </Glass>
  );
}

export function Divider(): ReactElement {
  return <span className="sq-divider-v" aria-hidden="true" />;
}
