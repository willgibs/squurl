import type { ComponentProps, ReactElement } from "react";
import { cx } from "./util.tsx";

export interface SwatchProps {
  /** Any CSS colour; shown as the hex label unless `label` is given. */
  color: string;
  label?: string;
  className?: string;
}

/** A colour from an item's palette (recipes §6): a 40 px block and its hex in tabular figures. */
export function Swatch({ color, label, className }: SwatchProps): ReactElement {
  return (
    <figure className={cx("sq-swatch", className)}>
      <span className="sq-swatch-block" style={{ background: color }} aria-hidden="true" />
      <figcaption className="sq-swatch-hex">{label ?? color.toUpperCase()}</figcaption>
    </figure>
  );
}

export interface SwatchButtonProps
  extends Omit<ComponentProps<"button">, "color" | "name" | "type" | "children"> {
  /** Any CSS colour, or a picture made of some. */
  color: string;
  /** The colour's name; the accessible name of the button. */
  name: string;
  pressed?: boolean;
  onPressedChange?: (pressed: boolean) => void;
  "data-preview"?: string | undefined;
}

/** A colour to search by (recipes §8). Chosen is a selection, so its ring is Ember. */
export function SwatchButton({
  color,
  name,
  pressed = false,
  onPressedChange,
  className,
  onClick,
  ...rest
}: SwatchButtonProps): ReactElement {
  return (
    <button
      {...rest}
      type="button"
      className={cx("sq-unbutton sq-swatch-button", className)}
      aria-label={name}
      aria-pressed={pressed}
      onClick={(e) => {
        onClick?.(e);
        onPressedChange?.(!pressed);
      }}
    >
      <span style={{ background: color }} />
    </button>
  );
}
