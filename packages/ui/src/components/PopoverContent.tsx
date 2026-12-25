import { Popover as BasePopover } from "@base-ui/react/popover";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import type { FinalFocus } from "../modal.ts";
import { useFinalFocus, usePopupLayerClass, useRootOpen } from "../popupRoot.ts";
import { usePopoverRoot } from "./Popover.tsx";
import { cx } from "./util.tsx";

type HowClosed = Parameters<
  Extract<ComponentProps<typeof BasePopover.Popup>["finalFocus"], (...a: never[]) => unknown>
>[0];
export interface PopoverContentProps {
  children: ReactNode;
  /** A section label at the top; it also names the popup. */
  title?: string;
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  sideOffset?: number;
  className?: string;
  /** What to place the popover against instead of its trigger. */
  anchor?: ComponentProps<typeof BasePopover.Positioner>["anchor"];
  /** What has the focus as it opens; by default the first control in it. */
  initialFocus?: ComponentProps<typeof BasePopover.Popup>["initialFocus"];
  /** Where focus goes when the popover closes; by default its trigger. As a menu's. */
  finalFocus?: FinalFocus<HowClosed> | undefined;
  /** Marks for whoever looks for the popover in the page, on its popup. */
  [mark: `data-${string}`]: string | undefined;
}

/**
 * A popover that holds text (recipes §8): the 97% overlay surface with the overlay blur, never
 * the 72% capsule tint. It grows from its trigger with the palette motion. Base UI's Root stands
 * here, as a menu's does (MenuContent.tsx).
 */
export function PopoverContent({
  children,
  title,
  side = "bottom",
  align = "start",
  sideOffset = 8,
  className,
  anchor,
  initialFocus,
  finalFocus,
  ...marks
}: PopoverContentProps): ReactElement {
  const popover = usePopoverRoot();
  const open = useRootOpen(popover);
  const layer = usePopupLayerClass();
  const focusAfter = useFinalFocus(finalFocus);
  return (
    <BasePopover.Root
      {...popover.props}
      handle={popover.handle}
      open={open}
      onOpenChange={popover.onOpenChange}
      actionsRef={popover.actionsRef}
    >
      <BasePopover.Portal>
        <BasePopover.Positioner
          className={layer}
          side={side}
          align={align}
          sideOffset={sideOffset}
          {...(anchor ? { anchor } : {})}
        >
          <BasePopover.Popup
            {...marks}
            className={cx("sq-glass sq-popover", className)}
            data-material="overlay"
            finalFocus={focusAfter}
            {...(initialFocus === undefined ? {} : { initialFocus })}
          >
            {title ? (
              <BasePopover.Title className="sq-popover-title">{title}</BasePopover.Title>
            ) : null}
            {children}
          </BasePopover.Popup>
        </BasePopover.Positioner>
      </BasePopover.Portal>
    </BasePopover.Root>
  );
}
