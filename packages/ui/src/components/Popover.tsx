import { mergeProps } from "@base-ui/react/merge-props";
import { Popover as BasePopover } from "@base-ui/react/popover";
import {
  type ComponentProps,
  createContext,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  useContext,
  useState,
} from "react";
import { PopupMovedOn, type PopupRoot, usePopupRoot } from "../modal.ts";
import { PopupLate, type Popups, usePopups } from "../popupPart.tsx";

type RootProps = ComponentProps<typeof BasePopover.Root>;

/** What a popover's triggers and its content share: they stand apart (popupPart.tsx). */
interface PopoverRoot
  extends PopupRoot<BasePopover.Root.ChangeEventDetails, BasePopover.Root.Actions> {
  handle: BasePopover.Handle<unknown>;
  /** The rest of what the popover was given, for Base UI's Root. */
  props: Omit<RootProps, "children" | "open" | "defaultOpen" | "onOpenChange" | "actionsRef">;
}
const PopoverContext = createContext<PopoverRoot | null>(null);
export function usePopoverRoot(): PopoverRoot {
  const popover = useContext(PopoverContext);
  if (!popover) throw new Error("This stands in a <Popover>.");
  return popover;
}

/**
 * Root: `open`, `defaultOpen`, `onOpenChange`. Escape and an outside press close it, and so does a
 * modal surface opening over it.
 */
export function Popover({
  children,
  open,
  defaultOpen,
  onOpenChange,
  actionsRef,
  ...props
}: Omit<RootProps, "children" | "handle"> & { children?: ReactNode }): ReactElement {
  const root = usePopupRoot({ open, defaultOpen, onOpenChange }, actionsRef);
  const [handle] = useState(() => BasePopover.createHandle<unknown>());
  return (
    <PopoverContext value={{ ...root, handle, props }}>
      <PopupMovedOn value={root.movedOn}>{children}</PopupMovedOn>
      {root.late ? <PopupLate /> : null}
    </PopoverContext>
  );
}

/** Pass your button through `render`, e.g. `<PopoverTrigger render={<IconButton …/>} />`. */
export function PopoverTrigger(props: ComponentProps<typeof BasePopover.Trigger>): ReactElement {
  const { handle, rooted, open, press } = usePopoverRoot();
  if (rooted) return <BasePopover.Trigger {...props} handle={handle} />;
  // Base UI hears no click yet: it is kept.
  const early = {
    "data-popup-open": open ? "" : undefined,
    onClick: (e: MouseEvent<HTMLElement>) => press(e.currentTarget, e.nativeEvent),
  };
  return (
    <BasePopover.Trigger
      {...mergeProps<typeof BasePopover.Trigger>(early, props)}
      handle={handle}
    />
  );
}

/** What a popover opens is drawn by its part (PopoverContent.tsx), from the moment that is here. */
export function PopoverContent(
  props: ComponentProps<Popups["PopoverContent"]>,
): ReactElement | null {
  const popups = usePopups();
  return popups ? <popups.PopoverContent {...props} /> : null;
}
