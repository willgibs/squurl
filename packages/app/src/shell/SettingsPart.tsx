// Settings as the shell mounts it: the page is a part of its own (./parts.ts). Until it has
// arrived, the host's menu item and the shell reach stand-in controls that keep the latest ask
// (Cmd+, , About Squurl, "Open Agents Page") and hand it to Settings when it connects, so an ask
// made in the first moments after launch still opens it.
import { type ReactElement, useEffect, useMemo, useRef } from "react";
import type { HostServices, SettingsControls } from "../host.ts";
import { usePart } from "../lazy.ts";
import { settingsPart } from "./parts.ts";
import type { SettingsProps } from "./Settings.tsx";

type Ask = (controls: SettingsControls) => void;

export function SettingsPart(props: SettingsProps): ReactElement | null {
  const Settings = usePart(settingsPart);
  const { host } = props;
  const asked = useRef<Ask | null>(null);

  useEffect(() => {
    if (Settings) return;
    return host.connectSettings?.({
      open: (page) => {
        asked.current = (c) => c.open(page);
      },
      openWhatsNew: () => {
        asked.current = (c) => c.openWhatsNew?.();
      },
      close: () => {
        asked.current = null;
      },
      toggle: () => {
        asked.current = asked.current ? null : (c) => c.open();
      },
      isOpen: () => asked.current !== null,
    });
  }, [host, Settings]);

  const handing = useMemo<HostServices>(
    () => ({
      ...host,
      connectSettings: (controls) => {
        const off = host.connectSettings?.(controls);
        const ask = asked.current;
        asked.current = null;
        ask?.(controls);
        return () => off?.();
      },
    }),
    [host],
  );

  return Settings ? <Settings {...props} host={handing} /> : null;
}
