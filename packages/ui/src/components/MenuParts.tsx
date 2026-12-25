// What only menus of the parts have in them: Menu.tsx comes with the first screen. All of it is drawn by the
// menus' own part (MenuContent.tsx), from the moment that is here.
import type { ComponentProps, ReactElement } from "react";
import { type Popups, usePopups } from "../popupPart.tsx";

type Of<K extends keyof Popups> = ComponentProps<Popups[K]>;
export function MenuGroup(props: Of<"MenuGroup">): ReactElement | null {
  const popups = usePopups();
  return popups ? <popups.MenuGroup {...props} /> : null;
}
export function MenuGroupLabel(props: Of<"MenuGroupLabel">): ReactElement | null {
  const popups = usePopups();
  return popups ? <popups.MenuGroupLabel {...props} /> : null;
}
export function MenuSeparator(): ReactElement | null {
  const popups = usePopups();
  return popups ? <popups.MenuSeparator /> : null;
}
export function MenuSubmenu(props: Of<"MenuSubmenu">): ReactElement | null {
  const popups = usePopups();
  return popups ? <popups.MenuSubmenu {...props} /> : null;
}
