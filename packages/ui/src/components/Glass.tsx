import type { HTMLAttributes, ReactElement, Ref } from "react";
import { cx } from "./util.tsx";

export type GlassMaterial = "glass" | "rail" | "chip" | "overlay";
export type GlassShape = "capsule" | "window" | "float" | "group" | "none";

export interface GlassProps extends HTMLAttributes<HTMLElement> {
  /** `glass` for capsules, `rail` for the sidebar, `chip` on cards, `overlay` for text panels. */
  material?: GlassMaterial;
  shape?: GlassShape;
  as?: "div" | "nav" | "aside" | "section" | "header" | "footer" | "label";
  /** The control a `label` is for; without it, the first one in it. */
  htmlFor?: string;
  ref?: Ref<HTMLElement>;
}

/** The one glass material (recipes §1). It floats over content and never animates. */
export function Glass({
  material = "glass",
  shape = "capsule",
  as: Tag = "div",
  className,
  ...rest
}: GlassProps): ReactElement {
  return (
    <Tag
      {...(rest as HTMLAttributes<HTMLElement>)}
      className={cx("sq-glass", className)}
      data-material={material === "glass" ? undefined : material}
      data-shape={shape === "none" ? undefined : shape}
    />
  );
}
