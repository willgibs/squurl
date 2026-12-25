import { type MouseEvent, type ReactElement, useRef } from "react";
import { along, useOneStop } from "../oneStop.ts";
import { Glass } from "./Glass.tsx";
import { cx } from "./util.tsx";

export interface ModeItem {
  id: string;
  label: string;
  href: string;
}

export interface ModeSwitcherProps {
  items: ModeItem[];
  /** The id of the current mode; it gets `aria-current="page"`. */
  current: string;
  /** Called instead of following the link (client-side navigation). */
  onNavigate?: (id: string) => void;
  /** Accessible name of the navigation landmark. */
  label?: string;
  className?: string;
}

const LEFT_AND_RIGHT = along("ArrowLeft", "ArrowRight", true);

/**
 * The toolbar's mode switcher (recipes §2): real links in a glass capsule. They are one stop of Tab,
 * on the mode that shows; Left and Right arrows (and Home, End) move between them.
 */
export function ModeSwitcher({
  items,
  current,
  onNavigate,
  label = "Mode",
  className,
}: ModeSwitcherProps): ReactElement {
  const box = useRef<HTMLElement>(null);
  useOneStop(box, "a", LEFT_AND_RIGHT);
  return (
    <Glass ref={box} as="nav" aria-label={label} className={cx("sq-mode", className)}>
      {items.map((item) => (
        <a
          key={item.id}
          href={item.href}
          className="sq-mode-link"
          data-word={item.label}
          aria-current={item.id === current ? "page" : undefined}
          onClick={
            onNavigate
              ? (event: MouseEvent) => {
                  event.preventDefault();
                  onNavigate(item.id);
                }
              : undefined
          }
        >
          {item.label}
        </a>
      ))}
    </Glass>
  );
}
