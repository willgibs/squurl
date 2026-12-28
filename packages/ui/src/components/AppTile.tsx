import { type ReactElement, type ReactNode, useState } from "react";

/**
 * What stands for an app before its name: its own icon where the host has one, and what is given (its
 * letter, or a glyph) until that is there, and for good where there is none. Both take the same room.
 */
export function AppTile({
  className,
  icon,
  kind,
  children,
}: {
  className: string;
  /** Address of the app's own icon. Only for an app that is certain: the letter claims nothing. */
  icon?: string | undefined;
  kind?: string | undefined;
  children: ReactNode;
}): ReactElement {
  const [there, setThere] = useState<string>();
  return (
    <span
      className={`${className} sq-app-tile`}
      data-kind={kind}
      data-icon={icon !== undefined && there === icon ? "" : undefined}
      aria-hidden="true"
    >
      {children}
      {icon === undefined ? null : (
        <img key={icon} src={icon} alt="" draggable={false} onLoad={() => setThere(icon)} />
      )}
    </span>
  );
}
