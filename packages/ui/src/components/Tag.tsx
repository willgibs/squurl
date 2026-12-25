import { X } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { cx, Icon } from "./util.tsx";

export interface TagProps {
  children: ReactNode;
  /** A colour dot before the text (a colour token in the search field). */
  swatch?: string;
  /** Makes it a link (a tag that filters the library). */
  href?: string;
  /** Adds a remove button; `removeLabel` names it (defaults to "Remove <text>"). */
  onRemove?: () => void;
  removeLabel?: string;
  className?: string;
  "data-preview"?: string | undefined;
}

/**
 * A tag or chip (recipes §6, §8): 24 px, the control fill, caption type. Text colour comes from
 * where it sits (primary on panels, on-glass inside glass). Never Ember.
 */
export function Tag({
  children,
  swatch,
  href,
  onRemove,
  removeLabel,
  className,
  "data-preview": preview,
}: TagProps): ReactElement {
  const attrs = {
    className: cx("sq-tag", className),
    "data-removable": onRemove ? "" : undefined,
    "data-has-swatch": swatch ? "" : undefined,
    "data-preview": preview,
  };
  const dot = swatch ? (
    <span className="sq-tag-swatch" style={{ background: swatch }} aria-hidden="true" />
  ) : null;
  if (href) {
    return (
      <a href={href} {...attrs}>
        {dot}
        {children}
      </a>
    );
  }
  return (
    <span {...attrs}>
      {dot}
      {children}
      {onRemove ? (
        <button
          type="button"
          className="sq-unbutton sq-tag-remove sq-reach"
          aria-label={removeLabel ?? `Remove ${typeof children === "string" ? children : "tag"}`}
          // The second click of a double click lands on the tag that took this one's place, and a
          // held Return's repeats on the one that took its focus.
          onClick={(e) => e.detail <= 1 && onRemove()}
          onKeyDown={(e) => {
            if (e.key === "Enter" && e.repeat) e.preventDefault();
          }}
        >
          <Icon icon={X} size={10} />
        </button>
      ) : null}
    </span>
  );
}
