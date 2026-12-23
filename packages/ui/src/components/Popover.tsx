import { Popover as BasePopover } from "@base-ui/react/popover";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import {
  type FinalFocus,
  PopupMovedOn,
  useFinalFocus,
  usePopupLayerClass,
  usePopupRoot,
} from "../modal.ts";
import { cx } from "./util.tsx";

/**
 * Root: `open`, `defaultOpen`, `onOpenChange`. Escape and an outside press close it, and so does a
 * modal surface opening over it.
 */
export function Popover({
  actionsRef,
  ...props
}: ComponentProps<typeof BasePopover.Root>): ReactElement {
  const { root, movedOn } = usePopupRoot(props, actionsRef);
  return (
    <PopupMovedOn value={movedOn}>
      <BasePopover.Root {...props} {...root} />
    </PopupMovedOn>
  );
}
/** Pass your button through `render`, e.g. `<PopoverTrigger render={<IconButton …/>} />`. */
export function PopoverTrigger(props: ComponentProps<typeof BasePopover.Trigger>): ReactElement {
  return <BasePopover.Trigger {...props} />;
}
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
  /** Where focus goes when the popover closes; by default its trigger. As a menu's. */
  finalFocus?: FinalFocus<HowClosed> | undefined;
  /** Marks for whoever looks for the popover in the page, on its popup. */
  [mark: `data-${string}`]: string | undefined;
}

/**
 * A popover that holds text (recipes §8): the 97% overlay surface with the overlay blur, never
 * the 72% capsule tint. It grows from its trigger with the palette motion.
 */
export function PopoverContent({
  children,
  title,
  side = "bottom",
  align = "start",
  sideOffset = 8,
  className,
  anchor,
  finalFocus,
  ...marks
}: PopoverContentProps): ReactElement {
  const layer = usePopupLayerClass();
  const focusAfter = useFinalFocus(finalFocus);
  return (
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
        >
          {title ? (
            <BasePopover.Title className="sq-popover-title">{title}</BasePopover.Title>
          ) : null}
          {children}
        </BasePopover.Popup>
      </BasePopover.Positioner>
    </BasePopover.Portal>
  );
}
