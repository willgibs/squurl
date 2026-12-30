// The rail hides by hand. Shown, its toggle is the rail top row's 28 px square
// muted button; hidden, a 40 px glass circle after the window buttons' place, on the toolbar's
// line. Both run the same toggle (⌃⌘S, View › Hide Sidebar, the palette's row).
import { Icon, IconButton, onlyFirstPress, Tooltip } from "@squurl/ui";
import { PanelLeft } from "lucide-react";
import type { MouseEvent, ReactElement } from "react";
import { RAIL_TOGGLE } from "./views.ts";

/** The rail's toggle: in the rail's top row while it shows, after the window buttons while hidden. */
export function RailToggle({
  hidden,
  onToggle,
}: {
  hidden: boolean;
  /** `byKey`: Return or Space, not a pointer. */
  onToggle(byKey: boolean): void;
}): ReactElement {
  const label = RAIL_TOGGLE[hidden ? 1 : 0];
  // A double click hides once, never hides and shows again.
  const click = (e: MouseEvent) => {
    if (e.detail <= 1) onToggle(e.detail === 0);
  };
  return (
    <Tooltip content={label}>
      {hidden ? (
        <button
          type="button"
          className="sq-unbutton sq-glass sq-shell-rail-show"
          data-shape="capsule"
          aria-label={label}
          aria-expanded={false}
          onClick={click}
          onKeyDown={onlyFirstPress}
        >
          <Icon icon={PanelLeft} />
        </button>
      ) : (
        <IconButton
          label={label}
          size={28}
          shape="square"
          tone="muted"
          className="sq-shell-rail-hide"
          aria-expanded={true}
          onClick={click}
        >
          <Icon icon={PanelLeft} />
        </IconButton>
      )}
    </Tooltip>
  );
}
