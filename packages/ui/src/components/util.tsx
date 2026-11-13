import type { LucideIcon } from "lucide-react";
import type { ReactElement } from "react";

/** Joins class names, skipping empty ones. */
export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

/**
 * A Lucide icon drawn the way the boards draw icons: outline, round caps, a 1.5 px stroke at any
 * size. Decorative by default; the control that holds it carries the name.
 */
export function Icon({
  icon: Glyph,
  size = 16,
}: {
  icon: LucideIcon;
  size?: number;
}): ReactElement {
  return (
    <Glyph
      className="sq-icon"
      size={size}
      strokeWidth={1.5}
      absoluteStrokeWidth
      aria-hidden="true"
      focusable="false"
    />
  );
}
