import type { ReactElement } from "react";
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

export interface SwatchButtonProps {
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
  "data-preview": preview,
}: SwatchButtonProps): ReactElement {
  return (
    <button
      type="button"
      className="sq-unbutton sq-swatch-button"
      aria-label={name}
      aria-pressed={pressed}
      onClick={() => onPressedChange?.(!pressed)}
      data-preview={preview}
    >
      <span style={{ background: color }} />
    </button>
  );
}
