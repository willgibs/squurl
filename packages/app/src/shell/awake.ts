// The bar and the window's own buttons over something that is only looked at, such as a board that is
// presented: they come as the pointer moves and go as it rests.
import {
  type PointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { STILL_MS } from "../boards/useStillness.ts";
import type { HostServices } from "../host.ts";

/** The pointer stays so long as it begins. */
const FIRST_MS = 900;
/** Where the window's own buttons are, from its top left corner. */
const BUTTONS = { w: 92, h: 52 };

/** What the pointer has brought: itself, or the bar with it. */
export type Awake = "pointer" | "bar" | null;

export function useAwake(o: {
  box: RefObject<HTMLElement | null>;
  /** The bar in it, a selector. Neither goes while the pointer or the focus is on it. */
  bar: string;
  hideWindowButtons: HostServices["hideWindowButtons"];
}): {
  awake: Awake;
  /** Brings the bar, and has it stay so long. */
  wake(ms?: number): void;
  /** Where the pointer was before it moved, and null where it only seems to: something moved under it. */
  moved(e: PointerEvent): { x: number; y: number } | null;
} {
  const { box, bar, hideWindowButtons } = o;
  const [awake, setAwake] = useState<Awake>("pointer");
  const seen = useRef({ x: Number.NaN, y: Number.NaN });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const sleep = useEffectEvent(() => {
    const { x, y } = seen.current;
    // They go and come with the pointer, so not from under it.
    const atButtons = hideWindowButtons && x < BUTTONS.w && y < BUTTONS.h;
    const inUse = box.current?.querySelector(bar)?.matches(":hover, :focus-within");
    if (atButtons || inUse) rouse("bar", STILL_MS);
    else setAwake(null);
  });
  const rouse = useCallback((as: Awake, ms: number) => {
    setAwake(as);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => sleep(), ms);
  }, []);
  const wake = useCallback((ms: number = STILL_MS) => rouse("bar", ms), [rouse]);
  useEffect(() => {
    rouse("pointer", FIRST_MS);
    return () => clearTimeout(timer.current);
  }, [rouse]);
  useEffect(() => hideWindowButtons?.(awake === null), [hideWindowButtons, awake]);
  useEffect(() => () => hideWindowButtons?.(false), [hideWindowButtons]);
  const moved = useCallback(
    (e: PointerEvent) => {
      const was = seen.current;
      if (e.clientX === was.x && e.clientY === was.y) return null;
      seen.current = { x: e.clientX, y: e.clientY };
      // The first says only where it is.
      if (!Number.isNaN(was.x)) wake();
      return was;
    },
    [wake],
  );
  return { awake, wake, moved };
}
