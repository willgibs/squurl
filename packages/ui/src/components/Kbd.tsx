import type { HTMLAttributes, ReactElement } from "react";
import { cx } from "./util.tsx";

export interface KbdProps extends HTMLAttributes<HTMLElement> {
  /** `capsule` is the hint inside a glass capsule (⌘K); `key` is a key cap in menus and help. */
  variant?: "capsule" | "key";
}

/** A keyboard key label: a real `<kbd>`. 11 px is allowed here (key caps are one of three uses). */
export function Kbd({ variant = "capsule", className, ...rest }: KbdProps): ReactElement {
  return <kbd {...rest} className={cx("sq-kbd", className)} data-variant={variant} />;
}

/** A key combination as separate key caps, read as one phrase. */
export function KeyCombo({ keys, label }: { keys: string[]; label?: string }): ReactElement {
  return (
    <kbd className="sq-kbd-group" aria-label={label}>
      {keys.map((key) => (
        <Kbd key={key} variant="key">
          {key}
        </Kbd>
      ))}
    </kbd>
  );
}
