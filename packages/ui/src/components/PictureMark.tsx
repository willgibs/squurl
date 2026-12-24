import type { CSSProperties, ReactElement, ReactNode, Ref } from "react";
import { cx } from "./util.tsx";

export interface PictureMarkProps {
  /** The picture; without one its color stands in. */
  src?: string | undefined;
  color?: string | undefined;
  /** How the picture lies on its color, where it does not cover it. */
  pictureStyle?: CSSProperties | undefined;
  /** No picture, but words: a few lines of text stand for them. Nothing at all is a plain tile. */
  words?: boolean;
  /** Nothing in it: the outline icon of what it is, without a tile. */
  icon?: ReactNode;
  className?: string | undefined;
  ref?: Ref<HTMLSpanElement>;
}

/** One picture at the size of an icon: what stands for a collection beside its name. */
export function PictureMark({
  src,
  color,
  pictureStyle,
  words = false,
  icon,
  className,
  ref,
}: PictureMarkProps): ReactElement {
  return (
    <span
      ref={ref}
      className={cx("sq-picture-mark", className)}
      style={color ? { backgroundColor: color } : undefined}
      data-empty={icon ? "" : undefined}
      aria-hidden="true"
    >
      {icon ? (
        icon
      ) : src ? (
        <img
          src={src}
          alt=""
          decoding="async"
          draggable={false}
          style={pictureStyle}
          // A picture that is gone leaves its color, never the browser's broken-image box.
          onError={(e) => {
            e.currentTarget.style.visibility = "hidden";
          }}
          onLoad={(e) => {
            e.currentTarget.style.visibility = "";
          }}
        />
      ) : words ? (
        <svg viewBox="0 0 18 18" aria-hidden="true">
          <path d="M5.5 6h7M5.5 9h7M5.5 12h4" />
        </svg>
      ) : null}
    </span>
  );
}
