import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import { timing } from "@squurl/tokens";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { KeyCombo } from "./Kbd.tsx";

/**
 * Wrap the app once. Without it every tooltip waits the full delay; inside it, moving from one
 * tooltip to the next opens the next at once (recipes §14).
 */
export function TooltipProvider({
  children,
  delay = timing.tooltipDelay,
}: {
  children?: ReactNode;
  delay?: number;
}): ReactElement {
  return <BaseTooltip.Provider delay={delay}>{children}</BaseTooltip.Provider>;
}

export interface TooltipProps {
  /** The element that shows the tooltip; it must accept a ref and props (a Button, IconButton). */
  children: ReactElement;
  content: ReactNode;
  /** Optional key combination shown after the text. */
  keys?: string[];
  side?: "top" | "bottom" | "left" | "right";
  /**
   * What it is placed beside, if not the trigger: an Inspector address sits below its whole
   * section, so it never covers the lines under the address (round 9).
   */
  anchor?: ComponentProps<typeof BaseTooltip.Positioner>["anchor"];
  /** Hover before it opens (`--sq-dur-tooltip-delay`); focus opens it at once. */
  delay?: number;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/**
 * A short label for a control (recipes §14: the overlay surface at caption size). Shown on
 * hover and on keyboard focus, hidden with Escape. It describes; it never holds the only name of
 * a control, so icon buttons still carry their own `label`.
 */
export function Tooltip({
  children,
  content,
  keys,
  side = "bottom",
  anchor,
  delay = timing.tooltipDelay,
  open,
  defaultOpen,
  onOpenChange,
}: TooltipProps): ReactElement {
  return (
    <BaseTooltip.Root
      {...(open === undefined ? {} : { open })}
      {...(defaultOpen === undefined ? {} : { defaultOpen })}
      {...(onOpenChange ? { onOpenChange: (next: boolean) => onOpenChange(next) } : {})}
    >
      <BaseTooltip.Trigger render={children} delay={delay} />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner
          className="sq-layer-tooltip"
          side={side}
          sideOffset={8}
          {...(anchor === undefined ? {} : { anchor })}
        >
          <BaseTooltip.Popup className="sq-glass sq-tooltip" data-material="overlay">
            {content}
            {keys ? <KeyCombo keys={keys} /> : null}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
}
