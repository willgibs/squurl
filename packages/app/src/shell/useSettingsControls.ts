import type { SettingsPage } from "@squurl/ui";
import { useMemo, useRef } from "react";
import type { HostServices, SettingsControls } from "../host.ts";

/**
 * Settings, for the parts of the window that lead into it ("Open Agents Page", "Manage Tags…",
 * "What’s New"): the same controls Settings hands the host once it is mounted. `host` is what
 * Settings is given, so both hear of them.
 */
export function useSettingsControls(host: HostServices): {
  host: HostServices;
  open(page: SettingsPage, line?: string): void;
  openWhatsNew(): void;
} {
  const controls = useRef<SettingsControls | null>(null);
  return useMemo(
    () => ({
      host: {
        ...host,
        connectSettings: (given) => {
          controls.current = given;
          const off = host.connectSettings?.(given);
          return () => {
            if (controls.current === given) controls.current = null;
            off?.();
          };
        },
      },
      open: (page, line) => controls.current?.open(page, line),
      openWhatsNew: () => controls.current?.openWhatsNew?.(),
    }),
    [host],
  );
}
