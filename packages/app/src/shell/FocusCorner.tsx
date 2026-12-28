// The focused view's top right corner: the Inspector's button, where there is one, Keep in Sight for a picture, and Close, in one capsule. Unlike the
// stage's other controls it does not recede: the way out is always on screen, at every width.
import { Glass, Icon, IconButton, Tooltip } from "@squurl/ui";
import { PanelRight, PictureInPicture2, X } from "lucide-react";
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
  /** Keeps what is shown in sight over the other apps; absent where it cannot be. */
  onKeepInSight?: (() => void) | undefined;
  onClose(): void;
  /** Pointer handlers that keep the stage's other controls while the pointer is here. */
  hold: { onPointerEnter(): void; onPointerLeave(): void };
}): ReactElement {
  return (
    <Glass className="sq-focus-capsule sq-focus-corner" role="group" aria-label="View" {...p.hold}>
      {p.inspector ? <InspectorButton {...p.inspector} /> : null}
      {p.onKeepInSight ? (
        <Tooltip content="Keep in Sight">
          <IconButton
            label="Keep in Sight"
            tone="on-glass"
            onClick={p.onKeepInSight}
            onKeyDown={heldReturn}
          >
            <Icon icon={PictureInPicture2} />
          </IconButton>
        </Tooltip>
      ) : null}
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
