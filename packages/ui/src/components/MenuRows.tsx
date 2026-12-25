import { type ComponentProps, type ReactElement, useRef } from "react";
import { useFades } from "../fades.ts";
import { cx } from "./util.tsx";

/** How far in from its top and its foot a menu that scrolls fades at most. */
const FADES = { above: 20, below: 20 };

/**
 * The rows of a menu, or of a list that looks like one, in a box of their own that scrolls: the glass
 * around them stands still and whole.
 */
export function MenuRows({ className, ...rest }: ComponentProps<"div">): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  useFades(ref, FADES);
  return <div role="presentation" {...rest} ref={ref} className={cx("sq-menu-rows", className)} />;
}
