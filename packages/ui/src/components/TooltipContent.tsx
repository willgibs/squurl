import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import { type ReactElement, useEffect } from "react";
import { KeyCombo } from "./Kbd.tsx";
import type { TooltipProps } from "./Tooltip.tsx";

/** What a tooltip opens: its trigger (Tooltip.tsx) reaches it through `handle`. */
export function TooltipContent({
  handle,
  asked,
  content,
  keys,
  side = "bottom",
  anchor,
  open,
  defaultOpen,
  onOpenChange,
}: Omit<TooltipProps, "children" | "delay"> & {
  handle: BaseTooltip.Handle<unknown>;
  /** The trigger's id, once it was hovered or focused for long enough before this was here. */
  asked: string | null;
}): ReactElement {
  useEffect(() => {
    if (asked && !handle.isOpen) handle.open(asked);
  }, [asked, handle]);
  return (
    <BaseTooltip.Root
      handle={handle}
      {...(open === undefined ? {} : { open })}
      {...(defaultOpen === undefined ? {} : { defaultOpen })}
      onOpenChange={(next, how) => {
        // Focus alone is not the keyboard's. In WebKit a pressed button gets none, and Base UI
        // takes the focus that something new is then given for the keyboard's.
        if (next && how.reason === "trigger-focus" && !how.trigger?.matches(":focus-visible"))
          how.cancel();
        else onOpenChange?.(next);
      }}
    >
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
