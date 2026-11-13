import type { CSSProperties, ReactElement, ReactNode } from "react";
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

/** The actions capsule: icon buttons, a divider, then the one ink button. */
export function ToolbarActions({
  children,
  label = "Library actions",
}: {
  children: ReactNode;
  label?: string;
}): ReactElement {
  return (
    <Glass role="toolbar" aria-label={label} className="sq-toolbar-actions">
      {children}
    </Glass>
  );
}

export function Divider(): ReactElement {
  return <span className="sq-divider-v" aria-hidden="true" />;
}
