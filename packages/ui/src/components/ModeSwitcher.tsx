import type { KeyboardEvent, MouseEvent, ReactElement } from "react";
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

/**
 * The toolbar's mode switcher (recipes §2): real links in a glass capsule. Each link is a tab
 * stop; Left and Right arrows (and Home, End) also move between them.
 */
export function ModeSwitcher({
  items,
  current,
  onNavigate,
  label = "Mode",
  className,
}: ModeSwitcherProps): ReactElement {
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const links = [...event.currentTarget.querySelectorAll<HTMLAnchorElement>("a")];
    const at = links.indexOf(document.activeElement as HTMLAnchorElement);
    if (at < 0) return;
    const next =
      event.key === "ArrowRight"
        ? (at + 1) % links.length
        : event.key === "ArrowLeft"
          ? (at - 1 + links.length) % links.length
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? links.length - 1
              : -1;
    if (next < 0) return;
    event.preventDefault();
    links[next]?.focus();
  };

  return (
    <Glass as="nav" aria-label={label} className={cx("sq-mode", className)} onKeyDown={onKeyDown}>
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
