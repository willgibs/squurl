// The controls over the pictures that are compared: how two of them stand, the zoom of all, and the way
// out. They are an open picture's (focus.css), at the same places, and recede as those do.
import { Glass, Icon, IconButton, Tooltip } from "@squurl/ui";
import { Columns2, Minus, Plus, SquareSplitHorizontal, X } from "lucide-react";
import type { ReactElement } from "react";
import { percent } from "../shell/zooming.ts";

const seg = (on: boolean) => ({
  type: "button" as const,
  className: "sq-unbutton sq-focus-seg",
  "aria-pressed": on,
});

export function CompareControls(p: {
  idle: boolean;
  width: number;
  /** Whether two lie over each other; null where there are more. */
  over: boolean | null;
  onOver(over: boolean): void;
  /** The finest picture's scale, or that all stand at Fit. */
  scale: number | "fit";
  /** They cannot be zoomed further out, or in. */
  least: boolean;
  most: boolean;
  onFit(): void;
  onFull(): void;
  onStep(dir: 1 | -1): void;
  onClose(): void;
}): ReactElement {
  const { scale } = p;
  const full = scale !== "fit" && Math.abs(scale - 1) < 1e-3;
  const readout =
    scale === "fit" || full ? null : (
      <span className="sq-focus-seg" data-on="">
        {percent(scale)}
      </span>
    );
  const under = scale !== "fit" && scale < 1;
  return (
    <>
      <div className="sq-focus-controls" data-idle={p.idle || undefined} style={{ width: p.width }}>
        {p.over === null ? null : (
          <Glass
            className="sq-focus-capsule sq-focus-counter sq-compare-ways"
            role="group"
            aria-label="Arrangement"
          >
            <button {...seg(!p.over)} aria-label="Side by Side" onClick={() => p.onOver(false)}>
              <Icon icon={Columns2} />
              <span>Side by Side</span>
            </button>
            <Tooltip content="Overlay" keys={["O"]}>
              <button {...seg(p.over)} aria-label="Overlay" onClick={() => p.onOver(true)}>
                <Icon icon={SquareSplitHorizontal} />
                <span>Overlay</span>
              </button>
            </Tooltip>
          </Glass>
        )}
        <Glass
          className="sq-focus-capsule sq-focus-zoom sq-compare-zoom"
          role="group"
          aria-label="Zoom"
        >
          <Tooltip content="Zoom Out" keys={["⌘", "−"]}>
            <IconButton
              label="Zoom Out"
              tone="on-glass"
              aria-disabled={p.least || undefined}
              onClick={() => p.onStep(-1)}
            >
              <Icon icon={Minus} />
            </IconButton>
          </Tooltip>
          <button {...seg(scale === "fit")} onClick={p.onFit}>
            Fit
          </button>
          {under ? readout : null}
          <button {...seg(full)} onClick={p.onFull}>
            100%
          </button>
          {under ? null : readout}
          <Tooltip content="Zoom In" keys={["⌘", "+"]}>
            <IconButton
              label="Zoom In"
              tone="on-glass"
              aria-disabled={p.most || undefined}
              onClick={() => p.onStep(1)}
            >
              <Icon icon={Plus} />
            </IconButton>
          </Tooltip>
        </Glass>
      </div>
      <Glass className="sq-focus-capsule sq-focus-corner" role="group" aria-label="View">
        <Tooltip content="Close" keys={["Esc"]}>
          <IconButton label="Close" tone="on-glass" onClick={p.onClose}>
            <Icon icon={X} />
          </IconButton>
        </Tooltip>
      </Glass>
    </>
  );
}
