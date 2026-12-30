import type {
  AnchorHTMLAttributes,
  ButtonHTMLAttributes,
  KeyboardEvent,
  ReactElement,
  ReactNode,
  Ref,
} from "react";
import { onlyFirstPress } from "./heldReturn.ts";
import { cx } from "./util.tsx";

export type ButtonVariant = "ink" | "neutral" | "outline" | "quiet" | "glass";
export type ButtonSize = "sm" | "md" | "lg";

interface ButtonOwnProps {
  /** `ink` is the one primary action per screen. Buttons are never Ember. */
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** A leading icon (use `<Icon>`). */
  icon?: ReactNode;
  children?: ReactNode;
}

export type ButtonProps = ButtonOwnProps &
  ButtonHTMLAttributes<HTMLButtonElement> & { href?: undefined; ref?: Ref<HTMLButtonElement> };
export type LinkButtonProps = ButtonOwnProps &
  AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; ref?: Ref<HTMLAnchorElement> };

/** The button's own keys, once a held key's repeats are taken out. */
const keys =
  <E extends HTMLElement>(own: ((e: KeyboardEvent<E>) => void) | undefined) =>
  (e: KeyboardEvent<E>): void => {
    onlyFirstPress(e);
    own?.(e);
  };

/** A real `<button>`, or a real `<a>` when given `href`. A held key presses it once. */
export function Button(props: ButtonProps | LinkButtonProps): ReactElement {
  const { variant = "neutral", size = "md", icon, children, className, ...rest } = props;
  const shared = {
    className: cx("sq-unbutton sq-button", className),
    "data-variant": variant,
    "data-size": size === "md" ? undefined : size,
    "data-has-icon": icon ? "" : undefined,
  };
  const content = (
    <>
      {icon}
      {children}
    </>
  );
  if (rest.href !== undefined) {
    const { href, onKeyDown, ...linkRest } = rest as AnchorHTMLAttributes<HTMLAnchorElement>;
    return (
      <a href={href} {...linkRest} onKeyDown={keys(onKeyDown)} {...shared}>
        {content}
      </a>
    );
  }
  const {
    type = "button",
    onKeyDown,
    ...buttonRest
  } = rest as ButtonHTMLAttributes<HTMLButtonElement>;
  return (
    <button type={type} {...buttonRest} onKeyDown={keys(onKeyDown)} {...shared}>
      {content}
    </button>
  );
}

export interface IconButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label"> {
  /** The accessible name; icon buttons have no visible text. */
  label: string;
  /** 32 in capsules, 28 in chips and the rail header, 24 beside section labels. */
  size?: 32 | 28 | 24;
  shape?: "round" | "square";
  tone?: "default" | "muted" | "on-glass";
  ref?: Ref<HTMLButtonElement>;
}

export function IconButton({
  label,
  size = 32,
  shape = "round",
  tone = "default",
  className,
  type = "button",
  onKeyDown,
  ...rest
}: IconButtonProps): ReactElement {
  return (
    <button
      type={type}
      aria-label={label}
      {...rest}
      onKeyDown={keys(onKeyDown)}
      className={cx("sq-unbutton sq-icon-button", className)}
      data-size={size === 32 ? undefined : String(size)}
      data-shape={shape === "round" ? undefined : shape}
      data-tone={tone === "default" ? undefined : tone}
    />
  );
}
