// The menu bar's page items: for each palette registry command a menu bar item runs, the title
// it shows (or its two titles, as the state turns). The host is told them with
// `HostServices.setMenuItems`; a chosen item comes back as `onMenuCommand` and runs the
// registry's command. A later lane adds its items here.
import type { MenuItemState } from "./host.ts";

interface MenuBarEntry {
  /** The title while the state is off, and while it is on (the same when it never turns). */
  titles: readonly [off: string, on: string];
}

/** Registry id to its menu bar titles, as round 15 gives them (title case). */
export const MENU_BAR: Readonly<Record<string, MenuBarEntry>> = {
  "rail.toggle": { titles: ["Hide Sidebar", "Show Sidebar"] },
};

/** The title of `command` for its state (`on`: the rail is hidden, for "rail.toggle"). */
export function menuTitle(command: string, on = false): string {
  const entry = MENU_BAR[command];
  if (!entry) throw new Error(`no menu bar item for ${command}`);
  return on ? entry.titles[1] : entry.titles[0];
}

/** What the page tells the host: every item, with its title and whether it can run now. */
export function menuItems(
  states: Readonly<Record<string, { on?: boolean; enabled: boolean }>>,
): MenuItemState[] {
  return Object.keys(MENU_BAR).map((command) => ({
    command,
    title: menuTitle(command, states[command]?.on ?? false),
    enabled: states[command]?.enabled ?? false,
  }));
}
