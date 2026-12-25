// Round 15, R15-1: the rail hides by hand. Shown, its toggle is the rail top row's 28 px square
// muted button; hidden, a 40 px glass circle after the window buttons' place, on the toolbar's
// line. Both run the same toggle (⌃⌘S, View › Hide Sidebar, the palette's row).
import { Icon, IconButton, Tooltip } from "@squurl/ui";
import { PanelLeft } from "lucide-react";
import type { KeyboardEvent, MouseEvent, ReactElement } from "react";
import { menuTitle } from "../menuBar.ts";

/** The rail's toggle: in the rail's top row while it shows, after the window buttons while hidden. */
export function RailToggle({
  hidden,
  onToggle,
}: {
  hidden: boolean;
  /** `byKey`: Return or Space, not a pointer. */
  onToggle(byKey: boolean): void;
}): ReactElement {
  const label = menuTitle("rail.toggle", hidden);
  // The second click of a double click does nothing: a double click hides once, never hides
  // and shows again.
  const click = (e: MouseEvent) => {
    if (e.detail <= 1) onToggle(e.detail === 0);
  };
  // A held Return or Space repeats its key, and the other toggle has the focus by then: only the
  // first press turns the rail.
  const key = (e: KeyboardEvent) => {
    if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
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
          onKeyDown={key}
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
          onKeyDown={key}
        >
          <Icon icon={PanelLeft} />
        </IconButton>
      )}
    </Tooltip>
  );
}
