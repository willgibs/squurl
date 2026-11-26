import { Check } from "lucide-react";
import {
  type CSSProperties,
  type HTMLAttributes,
  type ReactElement,
  type ReactNode,
  type Ref,
  useState,
} from "react";
import { Glass } from "./Glass.tsx";
import { cx, Icon } from "./util.tsx";

export interface CardProps extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  /** The artwork: a `<CardMedia>` or any element that fills the card. */
  children: ReactNode;
  selected?: boolean;
  /** Buttons for the actions chip at the top right (use `IconButton size={28}`). */
  actions?: ReactNode;
  /** The source line in the chip at the bottom left, e.g. "Web page · 3 Mar". */
  source?: ReactNode;
  ref?: Ref<HTMLDivElement>;
}

/**
 * A saved item (recipes §4), presentational: the grid owns selection, focus and roles and passes
 * them in (`selected`, `tabIndex`, `role`, `aria-*`). At rest only the artwork shows; hover or
 * focus inside brings the chips; selection draws the Ember ring and the tick.
 */
export function Card({
  children,
  selected = false,
  actions,
  source,
  className,
  ...rest
}: CardProps): ReactElement {
  const hasOverlay = Boolean(actions || source);
  return (
    <div {...rest} className={cx("sq-card", className)} data-selected={selected ? "" : undefined}>
      <div className="sq-card-frame">
        {children}
        {hasOverlay ? (
          <div className="sq-card-overlay">
            {actions ? (
              <Glass material="chip" shape="none" className="sq-card-actions">
                {actions}
              </Glass>
            ) : null}
            {source ? (
              <Glass material="chip" shape="none" className="sq-card-source">
                {source}
              </Glass>
            ) : null}
          </div>
        ) : null}
      </div>
      <span className="sq-card-tick" aria-hidden="true">
        <Icon icon={Check} size={14} />
      </span>
    </div>
  );
}

/**
 * The ratio for an item not measured yet (0 by 0 until ingest reads it), or any ratio that is not
 * a positive number: the 800 by 600 the core gives notes and URL items.
 */
const PLACEHOLDER_ASPECT = 800 / 600;

export interface CardMediaProps {
  /**
   * Width over height, stored at save time, so the card never reflows while loading. One that is
   * not a positive number (an unsized item) shows at the placeholder ratio.
   */
  aspect: number;
  /** The item's dominant colour: the first frame. */
  colour?: string;
  /** A tiny (32 px) preview, blurred and scaled up until the full image arrives. */
  preview?: string;
  src?: string;
  alt: string;
  /** Instead of `src`, any artwork element (an SVG in stories). */
  children?: ReactNode;
}

/** The blur-up image load (recipes §12). PLACEHOLDER: 16 px blur and a 240 ms fade. */
export function CardMedia({
  aspect,
  colour,
  preview,
  src,
  alt,
  children,
}: CardMediaProps): ReactElement {
  const [loaded, setLoaded] = useState(false);
  const style = {
    aspectRatio: String(aspect > 0 && Number.isFinite(aspect) ? aspect : PLACEHOLDER_ASPECT),
    ...(colour ? { "--sq-dominant-colour": colour } : {}),
  } as CSSProperties;
  return (
    <div className="sq-card-media" style={style}>
      {preview ? <img className="sq-card-preview" src={preview} alt="" aria-hidden="true" /> : null}
      {src ? (
        <img
          className="sq-card-full"
          src={src}
          alt={alt}
          data-loaded={loaded ? "" : undefined}
          onLoad={() => setLoaded(true)}
          decoding="async"
        />
      ) : null}
      {children}
    </div>
  );
}
