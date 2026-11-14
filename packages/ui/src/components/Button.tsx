import type {
  AnchorHTMLAttributes,
  ButtonHTMLAttributes,
  ReactElement,
  ReactNode,
  Ref,
} from "react";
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

/** A real `<button>`, or a real `<a>` when given `href` (recipes §10). */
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
    return (
      <a {...(rest as AnchorHTMLAttributes<HTMLAnchorElement>)} {...shared}>
        {content}
      </a>
    );
  }
  const { type = "button", ...buttonRest } = rest as ButtonHTMLAttributes<HTMLButtonElement>;
  return (
    <button type={type} {...buttonRest} {...shared}>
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
  ...rest
}: IconButtonProps): ReactElement {
  return (
    <button
      type={type}
      aria-label={label}
      {...rest}
      className={cx("sq-unbutton sq-icon-button", className)}
      data-size={size === 32 ? undefined : String(size)}
      data-shape={shape === "round" ? undefined : shape}
      data-tone={tone === "default" ? undefined : tone}
    />
  );
}
