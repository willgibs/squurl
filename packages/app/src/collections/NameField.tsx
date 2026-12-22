import { useRenameField } from "@squurl/ui";
import { type ReactElement, useRef, useState } from "react";
import { NAME_MAX } from "./names.ts";

/**
 * The name field for a new or renamed collection, by the one rename rule (`useRenameField`):
 * Return keeps, Escape cancels, leaving keeps; an empty or unchanged name keeps the old one.
 */
export function NameField({
  initial,
  label,
  placeholder,
  onDone,
}: {
  initial: string;
  label: string;
  placeholder?: string;
  /** `left`: focus went elsewhere (a click, Tab), and stays there. */
  onDone(name: string | null, left: boolean): void;
}): ReactElement {
  // The text the field opened with: the name may change elsewhere while it is open.
  const [opened] = useState(initial);
  const kept = useRef<string | null>(null);
  const field = useRenameField({
    keep: (text) => {
      const name = text.trim() || null;
      // An untouched field changes nothing, so it never puts back a name changed meanwhile.
      kept.current = name !== null && name !== opened.trim() ? name : null;
      return null;
    },
    close: (how) => onDone(how === "canceled" ? null : kept.current, how === "left"),
  });
  return (
    <input
      className="sq-collection-field"
      aria-label={label}
      defaultValue={opened}
      placeholder={placeholder}
      maxLength={NAME_MAX}
      autoComplete="off"
      spellCheck={false}
      // biome-ignore lint/a11y/noAutofocus: the field appears because the person asked to name.
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      onKeyDown={field.onKeyDown}
      onBlur={field.onBlur}
    />
  );
}
