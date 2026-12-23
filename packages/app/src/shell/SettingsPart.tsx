// Settings as the shell mounts it: the page is a part of its own (./parts.ts), fetched after the
// first screen or as soon as it is asked for. Until it has arrived, Cmd+, , the host's menu item
// and the shell reach stand-in controls that keep the latest ask (About Squurl, "Open Agents Page")
// and hand it to Settings when it connects, so an ask made in the first moments after launch still
// opens it.
import { type ReactElement, useEffect, useMemo, useRef, useState } from "react";
import type { HostServices, SettingsControls } from "../host.ts";
import { usePart } from "../lazy.ts";
import { settingsPart } from "./parts.ts";
import type { SettingsProps } from "./Settings.tsx";

type Ask = (controls: SettingsControls) => void;

export function SettingsPart(props: SettingsProps): ReactElement | null {
  const [wanted, setWanted] = useState(false);
  const Settings = usePart(settingsPart, wanted)?.Settings;
  const { host } = props;
  const asked = useRef<Ask | null>(null);

  useEffect(() => {
    if (Settings) return;
    const ask = (what: Ask) => {
      asked.current = what;
      setWanted(true);
    };
    const standIn: SettingsControls = {
      open: (page) => ask((c) => c.open(page)),
      openWhatsNew: () => ask((c) => c.openWhatsNew?.()),
      close: () => {
        asked.current = null;
      },
      toggle: () => {
        if (asked.current) asked.current = null;
        else ask((c) => c.open());
      },
      isOpen: () => asked.current !== null,
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "," || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
      e.preventDefault();
      if (!e.repeat) standIn.toggle();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    const off = host.connectSettings?.(standIn);
    return () => {
      window.removeEventListener("keydown", onKey, { capture: true });
      off?.();
    };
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
