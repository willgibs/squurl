import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import { timing } from "@squurl/tokens";
import {
  type ComponentProps,
  type FocusEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { usePart } from "../lazy.ts";
import { popupPart, usePopups } from "../popupPart.tsx";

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
 * Whether what has just got the focus got it by the keyboard. It can stand inside the trigger, as a
 * chip's button does whose hint is the whole chip's.
 */
export const byKeyboard = (focused: EventTarget | null): boolean =>
  focused instanceof Element && focused.matches(":focus-visible");

/**
 * Whether the pointer has rested on a control for `delay`, or the keyboard is on it, while there
 * is no code yet to open its hint (popupPart.tsx). Once there is, Base UI's trigger sees the rest.
 */
function useEarlyHint(delay: number) {
  const [asked, setAsked] = useState(false);
  const resting = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(resting.current), []);
  const leave = () => {
    clearTimeout(resting.current);
    setAsked(false);
  };
  const early = {
    onMouseMove: () => {
      if (popupPart.ready()) return;
      clearTimeout(resting.current);
      resting.current = setTimeout(() => setAsked(true), delay);
    },
    onFocus: (e: FocusEvent<HTMLElement>) => {
      if (!popupPart.ready() && byKeyboard(e.target)) setAsked(true);
    },
    onMouseLeave: leave,
    onPointerDown: leave,
    onBlur: leave,
  };
  return { asked, early };
}

/**
 * A short label for a control (recipes §14: the overlay surface at caption size). Shown on
 * hover and on keyboard focus, hidden with Escape. It describes; it never holds the only name of
 * a control, so icon buttons still carry their own `label`.
 */
export function Tooltip({
  children,
  delay = timing.tooltipDelay,
  ...hint
}: TooltipProps): ReactElement {
  const popups = usePopups();
  const [handle] = useState(() => BaseTooltip.createHandle<unknown>());
  const id = useId();
  const { asked, early } = useEarlyHint(delay);
  usePart(popupPart, asked || (hint.open ?? hint.defaultOpen ?? false));
  // A tooltip that comes when the code is here has nothing to keep.
  const [first] = useState(popups === null);
  return (
    <>
      <BaseTooltip.Trigger
        handle={handle}
        id={id}
        render={children}
        delay={delay}
        {...(first ? early : {})}
      />
      {popups ? (
        <popups.TooltipContent {...hint} handle={handle} asked={asked ? id : null} />
      ) : null}
    </>
  );
}
