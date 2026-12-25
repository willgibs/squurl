// The focused view's top right corner: the Inspector's button, where there is one, and Close, in one capsule. Unlike the
// stage's other controls it does not recede: the way out is always on screen, at every width.
import { Glass, Icon, IconButton, Tooltip } from "@squurl/ui";
import { PanelRight, X } from "lucide-react";
import type { KeyboardEvent, ReactElement } from "react";

/** The Inspector as its button needs it. */
export interface InspectorSwitch {
  shown: boolean;
  /** The Inspector's id, for the button's aria-controls. */
  id: string;
  toggle(): void;
}

/** A held Return's repeats are not more presses. */
const heldReturn = (e: KeyboardEvent) => {
  if (e.key === "Enter" && e.repeat) e.preventDefault();
};

export function FocusCorner(p: {
  inspector: InspectorSwitch | undefined;
  onClose(): void;
  /** Pointer handlers that keep the stage's other controls while the pointer is here. */
  hold: { onPointerEnter(): void; onPointerLeave(): void };
}): ReactElement {
  return (
    <Glass className="sq-focus-capsule sq-focus-corner" role="group" aria-label="View" {...p.hold}>
      {p.inspector ? <InspectorButton {...p.inspector} /> : null}
      <Tooltip content="Close" keys={["Esc"]}>
        <IconButton label="Close" tone="on-glass" onClick={p.onClose} onKeyDown={heldReturn}>
          <Icon icon={X} />
        </IconButton>
      </Tooltip>
    </Glass>
  );
}

function InspectorButton({ shown, id, toggle }: InspectorSwitch): ReactElement {
  const label = shown ? "Hide Inspector" : "Show Inspector";
  return (
    <Tooltip content={label} keys={["⌘", "I"]}>
      <IconButton
        label={label}
        tone="on-glass"
        aria-expanded={shown}
        aria-controls={id}
        // The second click of a double click is not another press.
        onClick={(e) => e.detail <= 1 && toggle()}
        onKeyDown={heldReturn}
      >
        <Icon icon={PanelRight} />
      </IconButton>
    </Tooltip>
  );
}
